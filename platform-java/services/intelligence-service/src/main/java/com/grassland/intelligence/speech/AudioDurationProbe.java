package com.grassland.intelligence.speech;

import com.grassland.intelligence.security.IntelligenceException;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

/** Extracts server-authoritative audio duration through a bounded local ffprobe process. */
@Component
public class AudioDurationProbe {

    private static final Logger logger = LoggerFactory.getLogger(AudioDurationProbe.class);

    private static final long PROCESS_TIMEOUT_SECONDS = 15L;

    private final String ffprobe;
    private final String ffmpeg;
    private final Path tempDirectory;
    private final Duration processTimeout;

    @Autowired
    public AudioDurationProbe(Environment environment) {
        this(
                environment.getProperty("speech.ffprobe-path", "ffprobe"),
                environment.getProperty("speech.ffmpeg-path", "ffmpeg"),
                Path.of(environment.getProperty(
                        "speech.temp-dir",
                        environment.getProperty("media.platform.temp-dir", "/tmp/grassland-media"))),
                Duration.ofSeconds(PROCESS_TIMEOUT_SECONDS));
    }

    AudioDurationProbe(String ffprobe, Path tempDirectory) {
        this(ffprobe, "ffmpeg", tempDirectory, Duration.ofSeconds(PROCESS_TIMEOUT_SECONDS));
    }

    AudioDurationProbe(String ffprobe, Path tempDirectory, Duration processTimeout) {
        this(ffprobe, "ffmpeg", tempDirectory, processTimeout);
    }

    AudioDurationProbe(String ffprobe, String ffmpeg, Path tempDirectory, Duration processTimeout) {
        this.ffprobe = ffprobe;
        this.ffmpeg = ffmpeg;
        this.tempDirectory = tempDirectory.toAbsolutePath().normalize();
        this.processTimeout = processTimeout;
    }

    /**
     * 探测结果：服务端权威时长 + 实际应送审的音频字节与容器类型（需要时已重封装）。
     * {@code mimeType} 为 null 表示未重封装，调用方沿用原始类型。
     */
    public record ProbedAudio(long durationMs, byte[] audio, String mimeType) {

        static ProbedAudio untouched(long durationMs, byte[] audio) {
            return new ProbedAudio(durationMs, audio, null);
        }
    }

    public long probe(byte[] bytes) {
        return probeAndNormalize(bytes, null).durationMs();
    }

    /**
     * 探测时长并在需要时归一化音频字节。浏览器 MediaRecorder 现场录音的 webm/mp4 不写容器级
     * 时长，部分 ASR 供应商（MiniMax 实测错误码 2013 "duration is N/A"）会拒收这类文件；
     * 容器时长缺失时先用包时间戳得出服务端权威时长，再用 ffmpeg 无损重封装（-c copy）补齐
     * 容器时长元数据后返回。重封装失败则退回原始字节（部分供应商仍可接受），不阻塞转写。
     */
    public ProbedAudio probeAndNormalize(byte[] bytes, String mimeType) {
        if (bytes == null || bytes.length == 0) {
            throw new IllegalArgumentException("语音音频不能为空");
        }
        Path temporary = null;
        try {
            Files.createDirectories(tempDirectory);
            temporary = Files.createTempFile(tempDirectory, "speech-audio-", ".tmp");
            Files.write(temporary, bytes);
            String containerDuration = runFfprobe(List.of(
                    ffprobe,
                    "-v", "error",
                    "-show_entries", "format=duration",
                    "-of", "default=noprint_wrappers=1:nokey=1",
                    temporary.toString()));
            try {
                return ProbedAudio.untouched(parseDurationMillis(containerDuration), bytes);
            } catch (IllegalArgumentException containerDurationMissing) {
                long durationMs = fallbackToPacketTimestamps(temporary);
                RemuxedAudio remuxed = remuxForProviderAcceptance(temporary, mimeType);
                return remuxed == null ? ProbedAudio.untouched(durationMs, bytes)
                        : new ProbedAudio(durationMs, remuxed.audio(), remuxed.mimeType());
            }
        } catch (IOException error) {
            throw new IntelligenceException(500, "语音音频时长探测不可用");
        } finally {
            if (temporary != null) {
                try {
                    Files.deleteIfExists(temporary);
                } catch (IOException ignored) {
                    // Best-effort cleanup without exposing the server-side path.
                }
            }
        }
    }

    /**
     * 重封装为 ASR 供应商普遍接受的容器：MiniMax 实测（错误码 2013）不接受
     * matroska/webm 容器，支持 wav/aiff/flac/alac/mp3/aac/opus/ogg。浏览器现场录音是
     * webm/opus 或 mp4/aac，均可 -c copy 无损换容器：webm→ogg（opus-in-ogg）、
     * mp4→adts（aac）。换容器同时补齐容器级时长。失败返回 null，调用方退回原始字节。
     */
    private RemuxedAudio remuxForProviderAcceptance(Path input, String mimeType) {
        Path output = null;
        try {
            output = Files.createTempFile(tempDirectory, "speech-audio-", ".remux.tmp");
            runFfprobe(List.of(
                    ffmpeg, "-y", "-v", "error",
                    "-i", input.toString(),
                    "-c", "copy",
                    "-f", remuxContainer(mimeType),
                    output.toString()));
            return new RemuxedAudio(Files.readAllBytes(output), remuxedMimeType(mimeType));
        } catch (IOException | RuntimeException error) {
            logger.warn("Speech audio remux failed; sending original bytes to provider: {}", error.getMessage());
            return null;
        } finally {
            if (output != null) {
                try {
                    Files.deleteIfExists(output);
                } catch (IOException ignored) {
                    // Best-effort cleanup without exposing the server-side path.
                }
            }
        }
    }

    private record RemuxedAudio(byte[] audio, String mimeType) {
    }

    private static String remuxContainer(String mimeType) {
        return mimeType != null && mimeType.toLowerCase(java.util.Locale.ROOT).contains("mp4") ? "adts" : "ogg";
    }

    private static String remuxedMimeType(String originalMimeType) {
        return originalMimeType != null && originalMimeType.toLowerCase(java.util.Locale.ROOT).contains("mp4")
                ? "audio/aac"
                : "audio/ogg";
    }

    /**
     * 浏览器 MediaRecorder 现场录音的 webm 不写容器级时长（ffprobe 输出 {@code N/A} 且退出码 0），
     * 此时退化为按音频包时间戳推算：最后一个音频包的 pts 即音频时长（偏差至多一个包，约 20ms）。
     */
    private long fallbackToPacketTimestamps(Path audio) throws IOException {
        String packets = runFfprobe(List.of(
                ffprobe,
                "-v", "error",
                "-select_streams", "a:0",
                "-show_entries", "packet=pts_time",
                "-of", "csv=p=0",
                audio.toString()));
        String lastPacketTimestamp = null;
        for (String line : packets.split("\\R")) {
            if (!line.isBlank()) {
                lastPacketTimestamp = line;
            }
        }
        try {
            return parseDurationMillis(lastPacketTimestamp);
        } catch (IllegalArgumentException error) {
            throw new IntelligenceException(422, "无法读取语音音频时长");
        }
    }

    private String runFfprobe(List<String> command) throws IOException {
        Process process = new ProcessBuilder(command)
                .redirectError(ProcessBuilder.Redirect.DISCARD)
                .start();
        try {
            if (!process.waitFor(processTimeout.toMillis(), TimeUnit.MILLISECONDS)) {
                process.destroyForcibly();
                throw new IntelligenceException(504, "语音音频时长探测超时");
            }
            String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            if (process.exitValue() != 0) {
                throw new IntelligenceException(422, "无法读取语音音频时长");
            }
            return output;
        } catch (InterruptedException error) {
            process.destroyForcibly();
            Thread.currentThread().interrupt();
            throw new IntelligenceException(503, "语音音频时长探测被中断");
        }
    }

    static long parseDurationMillis(String output) {
        try {
            if (output == null || output.isBlank()) {
                throw new NumberFormatException("missing duration");
            }
            double seconds = Double.parseDouble(output.trim());
            if (!Double.isFinite(seconds) || seconds <= 0) {
                throw new NumberFormatException("invalid duration");
            }
            double milliseconds = seconds * 1_000d;
            if (!Double.isFinite(milliseconds) || milliseconds >= Long.MAX_VALUE) {
                return Long.MAX_VALUE;
            }
            return Math.max(1L, Math.round(milliseconds));
        } catch (NumberFormatException error) {
            throw new IllegalArgumentException("无法读取语音音频时长");
        }
    }
}
