package com.grassland.intelligence.speech;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.grassland.intelligence.security.IntelligenceException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class AudioDurationProbeTest {

    @TempDir
    Path temp;

    @Test
    void parsesFinitePositiveSecondsAsMilliseconds() {
        assertThat(AudioDurationProbe.parseDurationMillis("12.345\n")).isEqualTo(12_345L);
        assertThat(AudioDurationProbe.parseDurationMillis(" 0.0001 ")).isEqualTo(1L);
        assertThat(AudioDurationProbe.parseDurationMillis("1e100")).isEqualTo(Long.MAX_VALUE);
    }

    @Test
    void rejectsMissingNonFiniteOrNonPositiveDurations() {
        for (String invalid : new String[] {null, "", "0", "-1", "NaN", "Infinity", "not-a-number"}) {
            assertThatThrownBy(() -> AudioDurationProbe.parseDurationMillis(invalid))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessage("无法读取语音音频时长");
        }
    }

    @Test
    void invokesFfprobeWithTheBoundedContractAndDeletesTheAudioFile() throws Exception {
        Path executable = temp.resolve("ffprobe-test");
        Files.writeString(executable, """
                #!/bin/sh
                printf '%s\\n' "$@" > "$0.args"
                printf '12.345\\n'
                """);
        assertThat(executable.toFile().setExecutable(true)).isTrue();

        AudioDurationProbe probe = new AudioDurationProbe(executable.toString(), temp);
        assertThat(probe.probe(new byte[] {1, 2, 3})).isEqualTo(12_345L);

        List<String> arguments = Files.readAllLines(temp.resolve("ffprobe-test.args"));
        assertThat(arguments.subList(0, 6)).containsExactly(
                "-v", "error", "-show_entries", "format=duration",
                "-of", "default=noprint_wrappers=1:nokey=1");
        Path audioFile = Path.of(arguments.get(6));
        assertThat(audioFile.getParent()).isEqualTo(temp);
        assertThat(audioFile).doesNotExist();
    }

    @Test
    void fallsBackToPacketTimestampsWhenContainerDurationIsMissing() throws Exception {
        Path executable = temp.resolve("ffprobe-webm");
        Path argsFile = temp.resolve("ffprobe-webm.args");
        Files.writeString(executable, """
                #!/bin/sh
                printf '%s\\n' "$@" >> '$ARGS'
                case "$*" in
                  *"format=duration"*) printf 'N/A\\n' ;;
                  *) printf '0.000000\\n0.020000\\n2.456000\\n' ;;
                esac
                """.replace("$ARGS", argsFile.toString()));
        assertThat(executable.toFile().setExecutable(true)).isTrue();

        AudioDurationProbe probe = new AudioDurationProbe(executable.toString(), temp);
        // 浏览器 MediaRecorder 的 webm：容器时长 N/A → 退化取最后一个音频包 pts（偏差至多一个包）。
        assertThat(probe.probe(new byte[] {1, 2, 3})).isEqualTo(2_456L);

        List<String> fallbackArgs = Files.readAllLines(argsFile).subList(7, 14);
        assertThat(fallbackArgs).containsExactly(
                "-v", "error", "-select_streams", "a:0",
                "-show_entries", "packet=pts_time", "-of");
    }

    @Test
    void mapsUnparsableFallbackOutputTo422() throws Exception {
        Path executable = temp.resolve("ffprobe-empty-packets");
        Files.writeString(executable, """
                #!/bin/sh
                case "$*" in
                  *"format=duration"*) printf 'N/A\\n' ;;
                  *) : ;;
                esac
                """);
        assertThat(executable.toFile().setExecutable(true)).isTrue();

        AudioDurationProbe probe = new AudioDurationProbe(executable.toString(), temp);
        assertThatThrownBy(() -> probe.probe(new byte[] {1, 2, 3}))
                .isInstanceOf(IntelligenceException.class)
                .satisfies(error -> assertThat(((IntelligenceException) error).status()).isEqualTo(422));
        try (var files = Files.list(temp)) {
            assertThat(files.filter(path -> path.getFileName().toString().startsWith("speech-audio-"))
                    .toList()).isEmpty();
        }
    }

    @Test
    void mapsNonzeroFfprobeExitTo422AndDeletesTheAudioFile() throws Exception {
        Path executable = temp.resolve("ffprobe-nonzero");
        Files.writeString(executable, """
                #!/bin/sh
                printf 'private ffprobe body' >&2
                exit 7
                """);
        assertThat(executable.toFile().setExecutable(true)).isTrue();

        AudioDurationProbe probe = new AudioDurationProbe(executable.toString(), temp);
        assertThatThrownBy(() -> probe.probe(new byte[] {1, 2, 3}))
                .isInstanceOf(IntelligenceException.class)
                .satisfies(error -> assertThat(((IntelligenceException) error).status()).isEqualTo(422));
        try (var files = Files.list(temp)) {
            assertThat(files.filter(path -> path.getFileName().toString().startsWith("speech-audio-"))
                    .toList()).isEmpty();
        }
    }

    @Test
    void mapsBoundedProbeTimeoutTo504TerminatesProcessAndDeletesTheAudioFile() throws Exception {
        Path executable = temp.resolve("ffprobe-timeout");
        Path pidFile = temp.resolve("ffprobe-timeout.pid");
        Files.writeString(executable, """
                #!/bin/sh
                printf '%%s\\n' "$$" > '%s'
                exec sleep 30
                """.formatted(pidFile));
        assertThat(executable.toFile().setExecutable(true)).isTrue();

        AudioDurationProbe probe = new AudioDurationProbe(
                executable.toString(), temp, Duration.ofSeconds(2));
        assertThatThrownBy(() -> probe.probe(new byte[] {1, 2, 3}))
                .isInstanceOf(IntelligenceException.class)
                .satisfies(error -> assertThat(((IntelligenceException) error).status()).isEqualTo(504));

        long pid = Long.parseLong(Files.readString(pidFile).trim());
        for (int i = 0; i < 20 && ProcessHandle.of(pid).map(ProcessHandle::isAlive).orElse(false); i++) {
            TimeUnit.MILLISECONDS.sleep(25);
        }
        assertThat(ProcessHandle.of(pid).map(ProcessHandle::isAlive).orElse(false)).isFalse();
        try (var files = Files.list(temp)) {
            assertThat(files.filter(path -> path.getFileName().toString().startsWith("speech-audio-"))
                    .toList()).isEmpty();
        }
    }

    @Test
    void normalizesWebmWithoutContainerDurationViaRemux() throws Exception {
        Path ffprobeFake = temp.resolve("ffprobe-webm-norm");
        Files.writeString(ffprobeFake, """
                #!/bin/sh
                case "$*" in
                  *"format=duration"*) printf 'N/A\\n' ;;
                  *) printf '0.000000\\n0.020000\\n2.456000\\n' ;;
                esac
                """);
        assertThat(ffprobeFake.toFile().setExecutable(true)).isTrue();
        Path ffmpegFake = temp.resolve("ffmpeg-fake");
        Path ffmpegArgs = temp.resolve("ffmpeg-fake.args");
        Files.writeString(ffmpegFake, """
                #!/bin/sh
                printf '%s\\n' "$@" > '$ARGS'
                printf 'REMUXED-AUDIO' > "${10}"
                """.replace("$ARGS", ffmpegArgs.toString()));
        assertThat(ffmpegFake.toFile().setExecutable(true)).isTrue();

        AudioDurationProbe probe = new AudioDurationProbe(
                ffprobeFake.toString(), ffmpegFake.toString(), temp, Duration.ofSeconds(15));
        AudioDurationProbe.ProbedAudio probed = probe.probeAndNormalize(new byte[] {1, 2, 3}, "audio/webm");

        assertThat(probed.durationMs()).isEqualTo(2_456L);
        assertThat(probed.audio()).isEqualTo("REMUXED-AUDIO".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        assertThat(probed.mimeType()).isEqualTo("audio/ogg");
        List<String> ffmpegInvocation = Files.readAllLines(ffmpegArgs);
        assertThat(ffmpegInvocation).containsSubsequence("-i", "-c", "copy", "-f", "ogg");
        try (var files = Files.list(temp)) {
            assertThat(files.filter(path -> path.getFileName().toString().contains(".remux.tmp"))
                    .toList()).isEmpty();
        }
    }

    @Test
    void keepsOriginalBytesWhenContainerDurationPresent() throws Exception {
        Path ffprobeFake = temp.resolve("ffprobe-has-duration");
        Files.writeString(ffprobeFake, "#!/bin/sh\nprintf '12.345\\n'\n");
        assertThat(ffprobeFake.toFile().setExecutable(true)).isTrue();
        Path ffmpegMustNotRun = temp.resolve("ffmpeg-must-not-run");
        Files.writeString(ffmpegMustNotRun, "#!/bin/sh\nexit 99\n");
        assertThat(ffmpegMustNotRun.toFile().setExecutable(true)).isTrue();

        AudioDurationProbe probe = new AudioDurationProbe(
                ffprobeFake.toString(), ffmpegMustNotRun.toString(), temp, Duration.ofSeconds(15));
        byte[] original = {4, 5, 6};
        AudioDurationProbe.ProbedAudio probed = probe.probeAndNormalize(original, "audio/webm");

        assertThat(probed.durationMs()).isEqualTo(12_345L);
        assertThat(probed.audio()).isSameAs(original);
        assertThat(probed.mimeType()).isNull();
    }

    @Test
    void fallsBackToOriginalBytesWhenRemuxFails() throws Exception {
        Path ffprobeFake = temp.resolve("ffprobe-webm-remux-fail");
        Files.writeString(ffprobeFake, """
                #!/bin/sh
                case "$*" in
                  *"format=duration"*) printf 'N/A\\n' ;;
                  *) printf '3.000000\\n' ;;
                esac
                """);
        assertThat(ffprobeFake.toFile().setExecutable(true)).isTrue();
        Path ffmpegBroken = temp.resolve("ffmpeg-broken");
        Files.writeString(ffmpegBroken, "#!/bin/sh\nexit 1\n");
        assertThat(ffmpegBroken.toFile().setExecutable(true)).isTrue();

        AudioDurationProbe probe = new AudioDurationProbe(
                ffprobeFake.toString(), ffmpegBroken.toString(), temp, Duration.ofSeconds(15));
        byte[] original = {7, 8, 9};
        AudioDurationProbe.ProbedAudio probed = probe.probeAndNormalize(original, "audio/mp4");

        assertThat(probed.durationMs()).isEqualTo(3_000L);
        assertThat(probed.audio()).isSameAs(original);
    }
}
