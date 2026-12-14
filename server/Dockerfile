FROM golang:1.26-alpine AS builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
ARG APP_VERSION=""
ARG BUILD_ID=""
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.appVersion=${APP_VERSION} -X main.buildID=${BUILD_ID}" -o /out/tract-api ./cmd/api

FROM alpine:3.22
RUN apk add --no-cache ca-certificates wget \
 && addgroup -S tract && adduser -S tract -G tract
COPY --from=builder /out/tract-api /usr/local/bin/tract-api
USER tract
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/tract-api"]
