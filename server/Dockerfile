FROM golang:1.26-alpine AS builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
ARG APP_VERSION=""
ARG BUILD_ID=""
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.appVersion=${APP_VERSION} -X main.buildID=${BUILD_ID}" -o /out/tract-api ./cmd/api \
 && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/tract-init ./cmd/tract-init \
 && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/tract-channel ./cmd/channel \
 && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/tract-migrate ./cmd/migrate

FROM alpine:3.22
RUN apk add --no-cache ca-certificates wget ffmpeg \
 && addgroup -S tract && adduser -S tract -G tract \
 && mkdir -p /var/lib/tract/stories /var/lib/tract/files && chown -R tract:tract /var/lib/tract
COPY --from=builder /out/tract-api /usr/local/bin/tract-api
COPY --from=builder /out/tract-init /usr/local/bin/tract-init
COPY --from=builder /out/tract-channel /usr/local/bin/tract-channel
COPY --from=builder /out/tract-migrate /usr/local/bin/tract-migrate
COPY --chown=tract:tract entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 0555 /usr/local/bin/entrypoint.sh
USER tract
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
