FROM maven:3.9.9-eclipse-temurin-17 AS build
WORKDIR /app

# Cache dependencies in their own layer so code-only changes rebuild fast
COPY pom.xml ./
RUN mvn -B dependency:go-offline

COPY src ./src
RUN mvn -B clean package -DskipTests

FROM eclipse-temurin:17-jre-jammy
WORKDIR /app

# curl is used by the HEALTHCHECK below
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --no-create-home fpl

COPY --from=build /app/target/*.jar app.jar
USER fpl

# Dokploy: prod profile reads DB_URL, DB_USERNAME, DB_PASSWORD, CORS_ALLOWED_ORIGINS
ENV SPRING_PROFILES_ACTIVE=prod \
    SERVER_PORT=8080 \
    JAVA_OPTS="-XX:MaxRAMPercentage=75 -XX:+UseSerialGC -Djava.security.egd=file:/dev/./urandom"

# Internal only: Traefik routes by domain, never publish this port on the host
EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=90s --retries=5 \
    CMD curl -fs http://localhost:${SERVER_PORT}/actuator/health || exit 1

ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar app.jar"]
