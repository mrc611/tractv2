# JS-мост вызывается из WebView по именам — не переименовывать.
-keepclassmembers class su.tract611.app.web.WebBridge {
    public *;
}
-keepattributes JavascriptInterface
