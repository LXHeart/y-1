package com.grassland.intelligence.config;

import java.lang.reflect.Method;
import org.springframework.beans.factory.config.BeanDefinition;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Role;
import org.springframework.core.env.Environment;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.scheduling.annotation.ScheduledAnnotationBeanPostProcessor;
import org.springframework.scheduling.config.TaskManagementConfigUtils;

@Configuration(proxyBeanMethods = false)
public class IntelligenceSchedulingConfig {
	@Bean(name = TaskManagementConfigUtils.SCHEDULED_ANNOTATION_PROCESSOR_BEAN_NAME)
	@Role(BeanDefinition.ROLE_INFRASTRUCTURE)
	static ScheduledAnnotationBeanPostProcessor scheduledProcessor(Environment environment) {
		var role = IntelligenceRuntimeRole.from(environment);
		return new ScheduledAnnotationBeanPostProcessor() {
			@Override
			protected void processScheduled(Scheduled scheduled, Method method, Object bean) {
				// Each replica must refresh its security allowlist; business/background jobs
				// belong to the Worker.
				if (allows(role, method.getDeclaringClass().getName()))
					super.processScheduled(scheduled, method, bean);
			}
		};
	}

	static boolean allows(IntelligenceRuntimeRole role, String declaringClass) {
		return role != IntelligenceRuntimeRole.API
				|| declaringClass.equals("com.grassland.intelligence.ai.controlplane.TrustedOriginRefreshWorker");
	}
}
