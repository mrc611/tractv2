# Android-клиент Tract

Нативный WebView-клиент для `https://tract.611.su` (чат, звонки, уведомления,
самообновление APK). Исходники — в `TractAndroid/`, актуальный манифест
обновлений — в `server/latest.json` (копируется в `public/android/latest.json`).

## Сборка

Нужны JDK 17+ и Android SDK (`platforms;android-34`, `build-tools;34.0.0`).

```bash
export JAVA_HOME=/usr/local/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME=/tmp/androidsdk
export TRACT_KEYSTORE=/path/to/tract-release.jks
export TRACT_KEYSTORE_PASSWORD=...
export TRACT_KEY_ALIAS=tract
export TRACT_KEY_PASSWORD="$TRACT_KEYSTORE_PASSWORD"
cd android/TractAndroid && ./gradlew assembleRelease
```

## Выпуск обновления

1. Поднимите `versionCode` и `versionName` в `TractAndroid/app/build.gradle.kts`.
2. Соберите `assembleRelease` (APK: `app/build/outputs/apk/release/app-release.apk`).
3. Скопируйте APK в `public/android/tract-<versionCode>.apk` и опубликуйте его
   ассетом GitHub Release (`gh release create ...`).
4. Обновите `public/android/latest.json` и `android/server/latest.json`:
   `versionCode`, `versionName`, `url`, `sha256`, `notes`.
5. Пересоберите и выложите веб-приложение — APK и манифест раздаются с
   `https://tract.611.su/android/...`, а `/api/android/latest` перенаправляет
   на `latest.json`.
