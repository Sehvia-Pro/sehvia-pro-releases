package de.sehvia.optik;

import android.app.Activity;
import android.app.AlertDialog;
import android.Manifest;
import android.content.Intent;
import android.content.ClipData;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.os.ParcelFileDescriptor;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.print.SehViaPdfWriter;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.ValueCallback;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import android.widget.FrameLayout;
import android.view.View;
import android.util.Base64;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private static final int CREATE_DOCUMENT_REQUEST = 4012;
    private static final int MICROPHONE_PERMISSION_REQUEST = 4013;
    private static final int CREATE_RECOVERY_DOCUMENT_REQUEST = 4014;
    private static final int OPEN_BACKUP_DOCUMENT_REQUEST = 4015;
    private static final String TEXT_SAVE_PREFERENCES = "sehvia_native_text_save_v1";
    private static final String TEXT_SAVE_PENDING_KEY = "pending";
    private static final String TEXT_SAVE_RESULT_KEY = "result";
    private static final String TEXT_SAVE_DIRECTORY = "pending-text-exports";
    private static final long TEXT_SAVE_TIMEOUT_MILLIS = 300000L;
    private WebView webView;
    private FrameLayout rootView;
    private SpeechRecognizer speechRecognizer;
    private boolean speechShouldContinue;
    private boolean visionFullscreen;
    private boolean textSaveResultDeliveryInFlight;
    private final List<WebView> temporaryPrintViews = new ArrayList<>();
    private final List<PdfGenerationState> activePdfGenerations = new ArrayList<>();
    private String legacyPendingFileName;
    private String legacyPendingMimeType;
    private String legacyPendingContent;
    private ValueCallback<Uri[]> backupFileCallback;
    private ServerSocket oneDriveLoopback;
    private volatile String pendingOneDriveRedirect;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        rootView = new FrameLayout(this);
        webView = new WebView(this);
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        rootView.addView(webView, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(rootView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setUserAgentString(settings.getUserAgentString() + " SehViaAndroid/3.14.117");

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");
        webView.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (backupFileCallback != null) backupFileCallback.onReceiveValue(null);
                backupFileCallback = callback;
                try {
                    Intent intent = params.createIntent();
                    startActivityForResult(intent, OPEN_BACKUP_DOCUMENT_REQUEST);
                } catch (Exception error) {
                    backupFileCallback = null;
                    callback.onReceiveValue(null);
                    Toast.makeText(MainActivity.this, "Dateiauswahl konnte nicht geöffnet werden.", Toast.LENGTH_LONG).show();
                }
                return true;
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                view.postDelayed(() -> deliverPersistedTextSaveResult(), 100);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme();
                if ("file".equals(scheme) || "data".equals(scheme) || "blob".equals(scheme)) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                catch (Exception ignored) { Toast.makeText(MainActivity.this, "Link konnte nicht geöffnet werden.", Toast.LENGTH_LONG).show(); }
                return true;
            }
        });
        webView.loadUrl("file:///android_asset/www/index.html?appVersion=3.14.117");
    }

    @Override
    protected void onResume() {
        super.onResume();
        expireStalePendingTextSave();
        if (webView != null) webView.postDelayed(() -> webView.evaluateJavascript(
            "if(window.sehviaAfterNativePrint)window.sehviaAfterNativePrint()", null), 250);
        if (webView != null) webView.postDelayed(() -> deliverPersistedTextSaveResult(), 350);
        if (webView != null) webView.postDelayed(() -> cleanupTemporaryPrintViews(), 1200);
        if (webView != null) webView.postDelayed(() -> deliverOneDriveRedirect(), 450);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && intent.getData() != null && "sehvia".equals(intent.getData().getScheme()) && "auth-complete".equals(intent.getData().getHost())) deliverOneDriveRedirect();
    }

    private void deliverOneDriveRedirect() {
        String address = pendingOneDriveRedirect;
        if (address == null || webView == null) return;
        pendingOneDriveRedirect = null;
        webView.evaluateJavascript("window.sehviaOneDriveRedirect&&window.sehviaOneDriveRedirect(" + JSONObject.quote(address) + ")", null);
    }

    private synchronized void stopOneDriveLoopbackServer() {
        if (oneDriveLoopback != null) try { oneDriveLoopback.close(); } catch (Exception ignored) {}
        oneDriveLoopback = null;
    }

    public final class AndroidBridge {
        @JavascriptInterface
        public String oneDrivePkceMaterial() {
            try {
                java.security.SecureRandom random = new java.security.SecureRandom();
                byte[] verifierBytes = new byte[64], stateBytes = new byte[24];
                random.nextBytes(verifierBytes); random.nextBytes(stateBytes);
                int flags = Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP;
                String verifier = Base64.encodeToString(verifierBytes, flags);
                String challenge = Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII)), flags);
                return new JSONObject().put("verifier", verifier).put("challenge", challenge).put("state", Base64.encodeToString(stateBytes, flags)).toString();
            } catch (Exception error) { throw new IllegalStateException("PKCE konnte nicht erzeugt werden", error); }
        }

        @JavascriptInterface
        public String beginOneDriveLoopback(String path) {
            if (path == null || !path.matches("/(?:[A-Za-z0-9._/-]{0,80})")) throw new IllegalArgumentException("Ungültiger OneDrive-Rückrufpfad");
            try {
                stopOneDriveLoopbackServer();
                final ServerSocket server = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"));
                server.setSoTimeout(600000);
                oneDriveLoopback = server;
                final int port = server.getLocalPort();
                new Thread(() -> {
                    try {
                        while (!server.isClosed()) {
                            try (Socket socket = server.accept()) {
                                socket.setSoTimeout(5000);
                                BufferedReader reader = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
                                String line = reader.readLine();
                                if (line == null || line.length() > 8192) continue;
                                String target = line.startsWith("GET ") ? line.substring(4, line.indexOf(' ', 4)) : "";
                                while ((line = reader.readLine()) != null && !line.isEmpty()) {}
                                boolean valid = target.equals(path) || target.startsWith(path + "?");
                                String page = valid ? "<!doctype html><meta charset=utf-8><title>SehVia PRO</title><p>Microsoft-Anmeldung abgeschlossen. Zur SehVia PRO App zurückkehren.</p><a href=\"sehvia://auth-complete\">SehVia PRO öffnen</a><script>location.href='sehvia://auth-complete'</script>" : "Nicht gefunden";
                                byte[] bytes = page.getBytes(StandardCharsets.UTF_8);
                                OutputStream output = socket.getOutputStream();
                                output.write(("HTTP/1.1 " + (valid ? "200 OK" : "404 Not Found") + "\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: " + bytes.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                                output.write(bytes); output.flush();
                                if (valid) { pendingOneDriveRedirect = "http://localhost:" + port + target; break; }
                            }
                        }
                    } catch (SocketTimeoutException ignored) {
                    } catch (Exception error) { android.util.Log.w("SehVia-OneDrive", "Rückruf fehlgeschlagen", error); }
                    finally { synchronized (MainActivity.this) { if (oneDriveLoopback == server) stopOneDriveLoopbackServer(); } }
                }, "SehVia-OneDrive-Callback").start();
                return "http://localhost:" + port + path;
            } catch (Exception error) { throw new IllegalStateException("OneDrive-Rückruf konnte nicht gestartet werden: " + error.getMessage(), error); }
        }

        @JavascriptInterface
        public void stopOneDriveLoopback() { stopOneDriveLoopbackServer(); }

        @JavascriptInterface
        public void appUpdateRequest(String requestId, String endpoint) {
            new Thread(() -> {
                int status = 0;
                String encoded = "";
                HttpURLConnection connection = null;
                try {
                    if (requestId == null || requestId.length() > 100 || endpoint == null || endpoint.length() > 2048)
                        throw new IllegalArgumentException("Ungültige Update-Anfrage");
                    URL url = new URL(endpoint);
                    for (int redirect = 0; redirect < 8; redirect++) {
                        if (!"https".equals(url.getProtocol()) || url.getHost().isEmpty() || url.getUserInfo() != null)
                            throw new IllegalArgumentException("Nur HTTPS-Update-Adressen erlaubt");
                        connection = (HttpURLConnection) url.openConnection();
                        connection.setUseCaches(false);
                        connection.setRequestProperty("Cache-Control", "no-cache");
                        connection.setInstanceFollowRedirects(false);
                        connection.setConnectTimeout(6000);
                        connection.setReadTimeout(8000);
                        connection.setRequestProperty("Accept", "application/json");
                        status = connection.getResponseCode();
                        if (status >= 300 && status < 400 && connection.getHeaderField("Location") != null) {
                            URL next = new URL(url, connection.getHeaderField("Location"));
                            connection.disconnect(); connection = null; url = next; continue;
                        }
                        InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
                        if (stream != null) try (InputStream input = stream; ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
                            byte[] chunk = new byte[4096]; int count;
                            while ((count = input.read(chunk)) != -1) {
                                if (buffer.size() + count > 65536) throw new IllegalStateException("Update-Datei zu groß");
                                buffer.write(chunk, 0, count);
                            }
                            encoded = Base64.encodeToString(buffer.toByteArray(), Base64.NO_WRAP);
                        }
                        break;
                    }
                } catch (Exception ignored) { status = 0; }
                finally { if (connection != null) connection.disconnect(); }
                final int finalStatus = status;
                final String finalEncoded = encoded;
                runOnUiThread(() -> webView.evaluateJavascript("window.sehviaAppUpdateNativeResult&&window.sehviaAppUpdateNativeResult(" +
                    JSONObject.quote(requestId) + "," + finalStatus + "," + JSONObject.quote(finalEncoded) + ")", null));
            }, "SehVia-Update-Check").start();
        }

        @JavascriptInterface
        public void installAppUpdate(String address, String expectedSha256) {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
                    new AlertDialog.Builder(MainActivity.this)
                        .setTitle("App-Update zulassen")
                        .setMessage("Für direkte SehVia-Updates bitte einmalig ‚Apps aus dieser Quelle zulassen‘ aktivieren. Danach erneut auf Jetzt aktualisieren tippen.")
                        .setPositiveButton("Einstellung öffnen", (dialog, which) -> startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()))))
                        .setNegativeButton("Später", null).show();
                    return;
                }
                new Thread(() -> {
                    HttpURLConnection connection = null;
                    File target = new File(new File(getCacheDir(), "updates"), "SehVia-Update.apk");
                    File pending = new File(target.getParentFile(), "SehVia-Update.pending.apk");
                    try {
                        if (address == null || expectedSha256 == null || !expectedSha256.matches("(?i)[0-9a-f]{64}")) throw new IllegalArgumentException("Update-Prüfsumme fehlt.");
                        target.getParentFile().mkdirs();
                        URL url = new URL(address);
                        boolean connected = false;
                        for (int redirect = 0; redirect < 8; redirect++) {
                            if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null) throw new IllegalArgumentException("Nur HTTPS-Downloads erlaubt.");
                            connection = (HttpURLConnection) url.openConnection(); connection.setInstanceFollowRedirects(false);
                            connection.setConnectTimeout(10000); connection.setReadTimeout(15000);
                            int code = connection.getResponseCode();
                            if (code >= 300 && code < 400 && connection.getHeaderField("Location") != null) {
                                URL next = new URL(url, connection.getHeaderField("Location")); connection.disconnect(); connection = null; url = next; continue;
                            }
                            if (code != 200) throw new IllegalStateException("Download fehlgeschlagen (HTTP " + code + ").");
                            connected = true; break;
                        }
                        if (!connected) throw new IllegalStateException("Zu viele Download-Weiterleitungen.");
                        updateInstallStatus("APK wird heruntergeladen …");
                        MessageDigest digest = MessageDigest.getInstance("SHA-256");
                        long total = 0, length = connection.getContentLengthLong();
                        try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(pending)) {
                            byte[] bytes = new byte[65536]; int count, lastPercent = -1;
                            while ((count = input.read(bytes)) != -1) {
                                total += count; if (total > 500L * 1024 * 1024) throw new IllegalStateException("Update-Datei zu groß.");
                                output.write(bytes, 0, count); digest.update(bytes, 0, count);
                                int percent = length > 0 ? (int)Math.min(100, total * 100 / length) : -1;
                                if (percent >= 0 && percent / 5 != lastPercent / 5) { lastPercent = percent; updateInstallStatus("APK wird heruntergeladen: " + percent + " %"); }
                            }
                        }
                        StringBuilder actual = new StringBuilder(); for (byte value : digest.digest()) actual.append(String.format("%02x", value & 0xff));
                        if (!actual.toString().equalsIgnoreCase(expectedSha256)) throw new IllegalStateException("Die APK-Prüfsumme stimmt nicht. Bitte erneut versuchen.");
                        android.content.pm.PackageInfo info = getPackageManager().getPackageArchiveInfo(pending.getAbsolutePath(), 0);
                        if (info == null || !getPackageName().equals(info.packageName)) throw new IllegalStateException("Die APK gehört nicht zu SehVia PRO.");
                        if (target.exists()) target.delete();
                        if (!pending.renameTo(target)) throw new IllegalStateException("Update-Datei konnte nicht vorbereitet werden.");
                        runOnUiThread(() -> {
                            try {
                                Uri fileUri = Uri.parse("content://" + getPackageName() + ".updateprovider/SehVia-Update.apk");
                                Intent intent = new Intent(Intent.ACTION_VIEW).setDataAndType(fileUri, "application/vnd.android.package-archive");
                                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                                startActivity(intent);
                                updateInstallStatus("Android-Systeminstaller geöffnet.");
                            } catch (Exception error) { updateInstallStatus("Systeminstaller konnte nicht geöffnet werden: " + error.getMessage()); }
                        });
                    } catch (Exception error) { pending.delete(); updateInstallStatus("Update fehlgeschlagen: " + error.getMessage()); }
                    finally { if (connection != null) connection.disconnect(); }
                }, "SehVia-APK-Update").start();
            });
        }

        private void updateInstallStatus(String message) {
            runOnUiThread(() -> webView.evaluateJavascript("window.sehviaAppUpdateInstallStatus&&window.sehviaAppUpdateInstallStatus(" + JSONObject.quote(message) + ")", null));
        }

        @JavascriptInterface
        public void openAppUpdateUrl(String address) {
            runOnUiThread(() -> {
                try {
                    Uri uri = Uri.parse(address);
                    if (!"https".equals(uri.getScheme()) || uri.getHost() == null || uri.getHost().isEmpty() || uri.getUserInfo() != null)
                        throw new IllegalArgumentException("Ungültige Update-Adresse");
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception error) { Toast.makeText(MainActivity.this, "Update-Link konnte nicht geöffnet werden.", Toast.LENGTH_LONG).show(); }
            });
        }

        @JavascriptInterface
        public void openMicrosoftLogin(String address) {
            runOnUiThread(() -> {
                try {
                    Uri uri = Uri.parse(address);
                    if (!"https".equals(uri.getScheme()) || uri.getPath() == null ||
                        !("login.microsoftonline.com".equalsIgnoreCase(uri.getHost()) && uri.getPath().matches("/[a-zA-Z0-9-]+/oauth2/v2\\.0/authorize") ||
                          "microsoft.com".equalsIgnoreCase(uri.getHost()) && "/devicelogin".equals(uri.getPath())))
                        throw new IllegalArgumentException("Ungültige Microsoft-Anmeldeseite");
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception error) { Toast.makeText(MainActivity.this, "Microsoft-Anmeldeseite konnte nicht geöffnet werden.", Toast.LENGTH_LONG).show(); }
            });
        }

        @JavascriptInterface
        public void oneDriveRequest(String requestId, String method, String endpoint, String contentType, String authorization, String body, String ifMatch, String ifNoneMatch) {
            new Thread(() -> {
                int status = 0;
                String response = "";
                HttpURLConnection connection = null;
                try {
                    if (requestId == null || requestId.length() > 100 || !("GET".equals(method) || "POST".equals(method) || "PUT".equals(method)) ||
                        endpoint == null || body == null || body.length() > 12000000 ||
                        (authorization != null && (authorization.contains("\r") || authorization.contains("\n"))) ||
                        (ifMatch != null && (ifMatch.contains("\r") || ifMatch.contains("\n"))) ||
                        (ifNoneMatch != null && (ifNoneMatch.contains("\r") || ifNoneMatch.contains("\n"))) ||
                        (contentType != null && (contentType.contains("\r") || contentType.contains("\n")))) throw new IllegalArgumentException("Ungültige OneDrive-Anfrage");
                    URL url = new URL(endpoint);
                    String host = url.getHost().toLowerCase(java.util.Locale.ROOT);
                    if (!"https".equals(url.getProtocol()) || !("login.microsoftonline.com".equals(host) || "graph.microsoft.com".equals(host)) ||
                        ("login.microsoftonline.com".equals(host) && (!"POST".equals(method) || !url.getPath().matches("/[a-zA-Z0-9-]+/oauth2/v2\\.0/(token|devicecode)"))) ||
                        ("graph.microsoft.com".equals(host) && !url.getPath().startsWith("/v1.0/me/drive/"))) throw new IllegalArgumentException("Microsoft-Ziel nicht erlaubt");
                    byte[] requestBytes = body.getBytes(StandardCharsets.UTF_8);
                    for (int redirects = 0; redirects < 4; redirects++) {
                        connection = (HttpURLConnection) url.openConnection();
                        connection.setInstanceFollowRedirects(false);
                        connection.setRequestMethod(method);
                        connection.setConnectTimeout(15000);
                        connection.setReadTimeout(30000);
                        connection.setRequestProperty("Accept", "application/json");
                        if (redirects == 0 && authorization != null && !authorization.isEmpty()) connection.setRequestProperty("Authorization", authorization);
                        if (redirects == 0 && ifMatch != null && !ifMatch.isEmpty()) connection.setRequestProperty("If-Match", ifMatch);
                        if (redirects == 0 && ifNoneMatch != null && !ifNoneMatch.isEmpty()) connection.setRequestProperty("If-None-Match", ifNoneMatch);
                        if (!"GET".equals(method)) {
                            connection.setRequestProperty("Content-Type", contentType == null || contentType.isEmpty() ? "application/json" : contentType);
                            connection.setDoOutput(true);
                            try (OutputStream output = connection.getOutputStream()) { output.write(requestBytes); }
                        }
                        status = connection.getResponseCode();
                        if (status >= 300 && status < 400 && "GET".equals(method) && connection.getHeaderField("Location") != null) {
                            URL next = new URL(url, connection.getHeaderField("Location"));
                            if (!"https".equals(next.getProtocol())) throw new IllegalArgumentException("Unsichere Microsoft-Weiterleitung");
                            connection.disconnect(); connection = null; url = next; continue;
                        }
                        InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
                        if (stream != null) {
                            try (InputStream input = stream; ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
                                byte[] chunk = new byte[8192]; int count;
                                while ((count = input.read(chunk)) != -1) {
                                    if (buffer.size() + count > 16000000) throw new IllegalStateException("OneDrive-Antwort zu groß");
                                    buffer.write(chunk, 0, count);
                                }
                                response = Base64.encodeToString(buffer.toByteArray(), Base64.NO_WRAP);
                            }
                        }
                        break;
                    }
                } catch (Exception error) {
                    status = 0;
                    response = Base64.encodeToString(("{\"error_description\":" + JSONObject.quote(error.getClass().getSimpleName() + ": " + String.valueOf(error.getMessage())) + "}").getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
                } finally { if (connection != null) connection.disconnect(); }
                final int finalStatus = status;
                final String finalResponse = response;
                runOnUiThread(() -> webView.evaluateJavascript("window.sehviaOneDriveNativeResult&&window.sehviaOneDriveNativeResult(" +
                    JSONObject.quote(requestId) + "," + finalStatus + "," + JSONObject.quote(finalResponse) + ")", null));
            }, "SehVia-OneDrive").start();
        }

        @JavascriptInterface
        public void papierkramRequest(String requestId, String subdomain, String token, String method, String path, String body) {
            new Thread(() -> {
                int status = 0;
                String response = "";
                String reason = "";
                HttpURLConnection connection = null;
                try {
                    if (requestId == null || requestId.length() > 100 || subdomain == null || !subdomain.matches("(?i)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?") ||
                        token == null || token.isEmpty() || token.contains("\r") || token.contains("\n") ||
                        !("GET".equals(method) || "POST".equals(method)) || path == null ||
                        !path.matches("/(?:contact/companies|income/(?:invoices|payment_terms))(?:/[0-9]+(?:/deliver)?)?(?:\\?[a-z0-9_=&]+)?") ||
                        (body != null && body.length() > 100000)) throw new IllegalArgumentException("Ungültige Papierkram-Anfrage");
                    URL url = new URL("https://" + subdomain + ".papierkram.de/api/v1" + path);
                    connection = (HttpURLConnection) url.openConnection();
                    connection.setInstanceFollowRedirects(false);
                    connection.setRequestMethod(method);
                    connection.setConnectTimeout(15000);
                    connection.setReadTimeout(15000);
                    connection.setRequestProperty("Accept", "application/json");
                    connection.setRequestProperty("Authorization", "Bearer " + token);
                    if ("POST".equals(method)) {
                        connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                        connection.setDoOutput(true);
                        byte[] bytes = (body == null || body.isEmpty() ? "{}" : body).getBytes(StandardCharsets.UTF_8);
                        try (OutputStream output = connection.getOutputStream()) { output.write(bytes); }
                    }
                    status = connection.getResponseCode();
                    reason = connection.getResponseMessage();
                    InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
                    if (stream != null) {
                        try (InputStream input = stream; ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
                            byte[] chunk = new byte[8192]; int count;
                            while ((count = input.read(chunk)) != -1) {
                                if (buffer.size() + count > 4000000) throw new IllegalStateException("Papierkram-Antwort zu groß");
                                buffer.write(chunk, 0, count);
                            }
                            response = buffer.toString("UTF-8");
                        }
                    }
                } catch (Exception error) {
                    response = "{\"message\":" + JSONObject.quote(error.getClass().getSimpleName() + ": " + String.valueOf(error.getMessage())) + "}";
                } finally { if (connection != null) connection.disconnect(); }
                final int finalStatus = status;
                final String finalResponse = response;
                final String finalReason = reason;
                runOnUiThread(() -> webView.evaluateJavascript("window.sehviaPapierkramNativeResult&&window.sehviaPapierkramNativeResult(" +
                    JSONObject.quote(requestId == null ? "" : requestId) + "," + finalStatus + "," + JSONObject.quote(finalResponse) + "," + JSONObject.quote(finalReason == null ? "" : finalReason) + ")", null));
            }, "SehVia-Papierkram").start();
        }

        @JavascriptInterface
        public void fetchCalendarIcs(String requestId, String calendarUrl) {
            new Thread(() -> {
                int status = 0;
                String response = "";
                HttpURLConnection connection = null;
                try {
                    if (requestId == null || requestId.length() > 100 || calendarUrl == null || calendarUrl.length() > 4000)
                        throw new IllegalArgumentException("Ungültige Kalender-URL");
                    URL url = new URL(calendarUrl);
                    for (int redirect = 0; redirect < 4; redirect++) {
                        if (!"https".equalsIgnoreCase(url.getProtocol()) || url.getUserInfo() != null || url.getPort() != -1)
                            throw new IllegalArgumentException("Kalender muss eine HTTPS-URL ohne Zugangsdaten sein");
                        String host = url.getHost();
                        if (host == null || host.isEmpty() || host.equalsIgnoreCase("localhost") || host.endsWith(".local"))
                            throw new IllegalArgumentException("Lokale Kalenderadresse ist nicht erlaubt");
                        for (InetAddress address : InetAddress.getAllByName(host)) {
                            if (address.isAnyLocalAddress() || address.isLoopbackAddress() || address.isLinkLocalAddress() || address.isSiteLocalAddress())
                                throw new IllegalArgumentException("Lokale Kalenderadresse ist nicht erlaubt");
                        }
                        connection = (HttpURLConnection) url.openConnection();
                        connection.setInstanceFollowRedirects(false);
                        connection.setConnectTimeout(12000);
                        connection.setReadTimeout(12000);
                        connection.setRequestProperty("Accept", "text/calendar, text/plain;q=0.8");
                        status = connection.getResponseCode();
                        if (status >= 300 && status < 400 && connection.getHeaderField("Location") != null) {
                            url = new URL(url, connection.getHeaderField("Location"));
                            connection.disconnect(); connection = null; continue;
                        }
                        InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
                        if (stream != null) try (InputStream input = stream; ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
                            byte[] chunk = new byte[8192]; int count;
                            while ((count = input.read(chunk)) != -1) {
                                if (buffer.size() + count > 2000000) throw new IllegalStateException("Kalenderdatei ist zu groß");
                                buffer.write(chunk, 0, count);
                            }
                            response = buffer.toString("UTF-8");
                        }
                        break;
                    }
                } catch (Exception error) { response = error.getClass().getSimpleName() + ": " + String.valueOf(error.getMessage()); }
                finally { if (connection != null) connection.disconnect(); }
                final int finalStatus = status;
                final String finalResponse = response;
                runOnUiThread(() -> webView.evaluateJavascript("window.sehviaCalendarFetchResult&&window.sehviaCalendarFetchResult(" +
                    JSONObject.quote(requestId == null ? "" : requestId) + "," + finalStatus + "," + JSONObject.quote(finalResponse) + ")", null));
            }, "SehVia-iCalendar").start();
        }

        @JavascriptInterface
        public void saveText(String fileName, String mimeType, String content) {
            beginLegacySaveText(fileName, mimeType, content);
        }

        @JavascriptInterface
        public void saveTextWithCallback(String requestId, String fileName, String mimeType, String content) {
            beginSaveText(requestId, fileName, mimeType, content);
        }

        @JavascriptInterface
        public void shareBackup(String fileName, String content) {
            runOnUiThread(() -> {
                try {
                    String name = safeFileName(fileName);
                    File directory = new File(getCacheDir(), "shared-pdf");
                    if (!directory.exists() && !directory.mkdirs()) throw new IllegalStateException("Temporärer Speicher nicht verfügbar.");
                    File output = new File(directory, UUID.randomUUID().toString() + "--" + name);
                    try (FileOutputStream stream = new FileOutputStream(output)) {
                        stream.write((content == null ? "" : content).getBytes(StandardCharsets.UTF_8));
                    }
                    Uri attachment = Uri.parse("content://de.sehvia.optik.pdfprovider/" + Uri.encode(output.getName()));
                    Intent intent = new Intent(Intent.ACTION_SEND);
                    intent.setType("application/json");
                    intent.putExtra(Intent.EXTRA_STREAM, attachment);
                    intent.setClipData(ClipData.newUri(getContentResolver(), name, attachment));
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(Intent.createChooser(intent, "Komplettsicherung teilen oder speichern"));
                } catch (Exception error) {
                    Toast.makeText(MainActivity.this, "Sicherung konnte nicht geteilt werden: " + error.getMessage(), Toast.LENGTH_LONG).show();
                }
            });
        }

        @JavascriptInterface
        public void printPage() {
            runOnUiThread(() -> webView.evaluateJavascript(
            "(document.body.classList.contains('workshop-a5-print-mode')||document.body.classList.contains('universal-workshop-mode'))?'workshop':(document.body.classList.contains('house-visit-roll-57-mode')?'roll57':(document.body.classList.contains('house-visit-print-mode')?'a5':'normal'))",
                result -> {
                    PrintManager manager = (PrintManager) getSystemService(PRINT_SERVICE);
                    PrintAttributes.Builder builder = new PrintAttributes.Builder();
                    String title = "SehVia-Auftrag";
                    if ("\"workshop\"".equals(result)) {
                        title = "SehVia-Werkstatt-Auftrag-A5-Quer";
                        builder.setMediaSize(PrintAttributes.MediaSize.ISO_A5.asLandscape());
                        builder.setResolution(new PrintAttributes.Resolution("sehvia-a5-landscape", "SehVia A5 Quer 600 dpi", 600, 600));
                        builder.setMinMargins(PrintAttributes.Margins.NO_MARGINS);
                    } else if ("\"roll57\"".equals(result)) {
                        title = "SehVia-Hausbesuch-Bon-57mm";
                        builder.setMediaSize(new PrintAttributes.MediaSize("sehvia_roll_57", "SehVia Bon 57 mm", 2244, 12000));
                        builder.setResolution(new PrintAttributes.Resolution("sehvia-roll-57", "SehVia Bon 57 mm 600 dpi", 600, 600));
                        builder.setMinMargins(PrintAttributes.Margins.NO_MARGINS);
                    } else if ("\"a5\"".equals(result)) {
                        title = "SehVia-Hausbesuch-Quittung";
                        builder.setMediaSize(PrintAttributes.MediaSize.ISO_A5.asPortrait());
                        builder.setResolution(new PrintAttributes.Resolution("sehvia-a5", "SehVia A5 600 dpi", 600, 600));
                        builder.setMinMargins(PrintAttributes.Margins.NO_MARGINS);
                    }
                    manager.print(title, webView.createPrintDocumentAdapter(title), builder.build());
                }));
        }

        @JavascriptInterface
        public void printHtml(String title, String html, String format) {
            runOnUiThread(() -> {
                try {
                    Toast.makeText(MainActivity.this, "Druckdialog wird vorbereitet …", Toast.LENGTH_SHORT).show();
                    createIsolatedPrintJob(title, html, format);
                } catch (Exception error) {
                    Toast.makeText(MainActivity.this,
                        "Druckdialog konnte nicht gestartet werden: " + error.getMessage(),
                        Toast.LENGTH_LONG).show();
                }
            });
        }

        @JavascriptInterface
        public void composeEmail(String recipient, String subject, String body) {
            runOnUiThread(() -> {
                try {
                    String uri = "mailto:" + Uri.encode(recipient == null ? "" : recipient)
                        + "?subject=" + Uri.encode(subject == null ? "" : subject)
                        + "&body=" + Uri.encode(body == null ? "" : body);
                    Intent intent = new Intent(Intent.ACTION_SENDTO, Uri.parse(uri));
                    startActivity(Intent.createChooser(intent, "Status-E-Mail senden"));
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Keine E-Mail-App verfügbar.", Toast.LENGTH_LONG).show();
                }
            });
        }

        @JavascriptInterface
        public void openWhatsApp(String phone, String message) {
            runOnUiThread(() -> {
                String digits = phone == null ? "" : phone.replaceAll("[^0-9]", "");
                if (digits.length() < 8 || digits.length() > 15) {
                    Toast.makeText(MainActivity.this, "Keine gültige WhatsApp-Telefonnummer hinterlegt.", Toast.LENGTH_LONG).show();
                    return;
                }
                try {
                    Uri uri = Uri.parse("https://wa.me/" + digits + "?text=" + Uri.encode(message == null ? "" : message));
                    Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                    startActivity(Intent.createChooser(intent, "WhatsApp oder Browser öffnen"));
                } catch (Exception ignored) {
                    Toast.makeText(MainActivity.this, "WhatsApp oder ein geeigneter Browser ist nicht verfügbar.", Toast.LENGTH_LONG).show();
                }
            });
        }

        @JavascriptInterface
        public void composeEmailWithPdf(String recipient, String subject, String body, String fileName, String html) {
            runOnUiThread(() -> createPdfAndComposeEmail(recipient, subject, body, fileName, html));
        }

        @JavascriptInterface
        public void composeEmailWithPdfs(String recipient, String subject, String body,
                                         String fileName1, String html1, String fileName2, String html2) {
            runOnUiThread(() -> createPdfsAndComposeEmail(
                recipient, subject, body, fileName1, html1, fileName2, html2));
        }

        @JavascriptInterface
        public void showInfo(String message) {
            runOnUiThread(() -> new AlertDialog.Builder(MainActivity.this)
                .setTitle("SehVia PRO").setMessage(message).setPositiveButton("OK", null).show());
        }

        @JavascriptInterface
        public void startSpeech() {
            runOnUiThread(() -> beginSpeechRecognition());
        }

        @JavascriptInterface
        public void stopSpeech() {
            runOnUiThread(() -> stopSpeechRecognition());
        }

        @JavascriptInterface
        public void setFullscreen(boolean active) {
            runOnUiThread(() -> {
                visionFullscreen = active;
                int flags = active
                    ? android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | android.view.View.SYSTEM_UI_FLAG_FULLSCREEN | android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    : android.view.View.SYSTEM_UI_FLAG_VISIBLE;
                getWindow().getDecorView().setSystemUiVisibility(flags);
            });
        }
    }

    private void createIsolatedPrintJob(String requestedTitle, String html, String format) {
        final boolean a5Landscape = "A5_LANDSCAPE".equals(format);
        final boolean a5Portrait = "A5_PORTRAIT".equals(format);
        final boolean roll57 = "ROLL57".equals(format);
        int requestedRollWidth = 0;
        if (format != null && format.startsWith("ROLL_MM:")) {
            try { requestedRollWidth = Integer.parseInt(format.substring(8)); } catch (NumberFormatException ignored) { }
        }
        float labelWidthMm = 0;
        float labelHeightMm = 0;
        if (format != null && format.startsWith("LABEL_MM:")) {
            try {
                String[] dimensions = format.substring(9).split(":");
                labelWidthMm = Float.parseFloat(dimensions[0]);
                labelHeightMm = Float.parseFloat(dimensions[1]);
            } catch (Exception ignored) { }
        }
        final boolean customLabel = labelWidthMm >= 1 && labelWidthMm <= 210 && labelHeightMm >= 1 && labelHeightMm <= 297;
        final float customWidthMm = labelWidthMm;
        final float customHeightMm = labelHeightMm;
        final int rollWidthMm = requestedRollWidth >= 40 && requestedRollWidth <= 120 ? requestedRollWidth : (roll57 ? 57 : 0);
        final int width = roll57 ? Math.round(216 * getResources().getDisplayMetrics().density)
            : (customLabel ? Math.round(216f * customWidthMm / 57f * getResources().getDisplayMetrics().density)
            : (rollWidthMm > 0 ? Math.round(216f * rollWidthMm / 57f * getResources().getDisplayMetrics().density)
            : (a5Portrait ? 559 : 794)));
        final int height = roll57 ? 1134 : (customLabel ? Math.max(1, Math.round(width * customHeightMm / customWidthMm))
            : (rollWidthMm > 0 ? 1134 : (a5Landscape ? 559 : (a5Portrait ? 794 : 1123))));
        final String title = safeFileName(requestedTitle == null ? "SehVia-Dokument" : requestedTitle).replace(".pdf", "");
        WebView printView = new WebView(this);
        temporaryPrintViews.add(printView);
        printView.setAlpha(0.01f);
        printView.setBackgroundColor(android.graphics.Color.WHITE);
        WebSettings settings = printView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDefaultTextEncodingName("utf-8");
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        settings.setTextZoom(100);
        rootView.addView(printView, 0, new FrameLayout.LayoutParams(width, height));
        printView.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView view, String url) {
                waitForPrintImages(view, title, a5Landscape, a5Portrait, rollWidthMm, customLabel, customWidthMm, customHeightMm, width, height, 0);
            }
        });
        String source = html == null ? "<html><body>SehVia-Dokument</body></html>" : html;
        printView.loadDataWithBaseURL("file:///android_asset/www/", source, "text/html", "UTF-8", null);
    }

    private void waitForPrintImages(WebView view, String title, boolean a5Landscape, boolean a5Portrait, int rollWidthMm,
                                    boolean customLabel, float labelWidthMm, float labelHeightMm,
                                    int width, int height, int attempt) {
        view.evaluateJavascript(
            "(function(){var a=[].slice.call(document.images);return a.every(function(i){return i.complete&&i.naturalWidth>0;});})()",
            ready -> {
                if (!"true".equals(ready) && attempt < 30) {
                    view.postDelayed(() -> waitForPrintImages(view, title, a5Landscape, a5Portrait, rollWidthMm, customLabel, labelWidthMm, labelHeightMm, width, height, attempt + 1), 150);
                    return;
                }
                view.measure(
                    android.view.View.MeasureSpec.makeMeasureSpec(width, android.view.View.MeasureSpec.EXACTLY),
                    android.view.View.MeasureSpec.makeMeasureSpec(height, android.view.View.MeasureSpec.EXACTLY));
                view.layout(0, 0, width, height);
                PrintManager manager = (PrintManager)getSystemService(PRINT_SERVICE);
                PrintAttributes attributes = customLabel
                    ? createLabelPrintAttributes(labelWidthMm, labelHeightMm)
                    : createDocumentPrintAttributes(a5Landscape, a5Portrait, rollWidthMm > 0, rollWidthMm);
                view.postDelayed(() -> {
                    try {
                        manager.print(title, view.createPrintDocumentAdapter(title), attributes);
                    } catch (Exception error) {
                        Toast.makeText(MainActivity.this,
                            "Android-Druckdienst konnte nicht geöffnet werden: " + error.getMessage(),
                            Toast.LENGTH_LONG).show();
                    }
                }, 150);
            });
    }

    private PrintAttributes createDocumentPrintAttributes(boolean a5Landscape, boolean a5Portrait, boolean roll57) {
        return createDocumentPrintAttributes(a5Landscape, a5Portrait, roll57, 57);
    }

    private PrintAttributes createLabelPrintAttributes(float widthMm, float heightMm) {
        return new PrintAttributes.Builder()
            .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
            .setResolution(new PrintAttributes.Resolution("sehvia-label", "SehVia Etikett 600 dpi", 600, 600))
            .setMediaSize(new PrintAttributes.MediaSize("sehvia_label_custom", "SehVia Etikett " + widthMm + " × " + heightMm + " mm",
                Math.round(widthMm * 39.3701f), Math.round(heightMm * 39.3701f)))
            .build();
    }

    private PrintAttributes createDocumentPrintAttributes(boolean a5Landscape, boolean a5Portrait, boolean roll57, int rollWidthMm) {
        PrintAttributes.Builder attributes = new PrintAttributes.Builder()
            .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
            .setResolution(new PrintAttributes.Resolution("sehvia-document", "SehVia 600 dpi", 600, 600));
        if (roll57) {
            attributes.setMediaSize(new PrintAttributes.MediaSize(
                rollWidthMm == 57 ? "sehvia_roll_57_unified" : "sehvia_roll_"+rollWidthMm+"_labels",
                rollWidthMm == 57 ? "SehVia Bon 57 mm" : "SehVia Rolle "+rollWidthMm+" mm",
                Math.round(rollWidthMm * 39.3701f), 11811));
        } else {
            attributes.setMediaSize(a5Landscape
                ? PrintAttributes.MediaSize.ISO_A5.asLandscape()
                : (a5Portrait ? PrintAttributes.MediaSize.ISO_A5.asPortrait() : PrintAttributes.MediaSize.ISO_A4.asPortrait()));
        }
        return attributes.build();
    }

    private void cleanupTemporaryPrintViews() {
        for (WebView view : new ArrayList<>(temporaryPrintViews)) {
            try {
                rootView.removeView(view);
                view.destroy();
            } catch (Exception ignored) {}
        }
        temporaryPrintViews.clear();
    }

    private void createPdfAndComposeEmail(String recipient, String subject, String body, String requestedName, String html) {
        File directory = new File(getCacheDir(), "shared-pdf");
        if (!directory.exists() && !directory.mkdirs()) {
            Toast.makeText(this, "PDF-Ordner konnte nicht erstellt werden.", Toast.LENGTH_LONG).show();
            return;
        }
        Toast.makeText(this, "PDF wird erstellt …", Toast.LENGTH_SHORT).show();
        createPdfFile(directory, requestedName, html, new PdfReadyCallback() {
            @Override public void onReady(File pdf) {
                sharePdfEmail(pdf, recipient, subject, body);
            }
            @Override public void onError(Exception error) {
                showPdfCreationError(error);
            }
        });
    }

    private interface PdfReadyCallback {
        void onReady(File pdf);
        void onError(Exception error);
    }

    private void createPdfsAndComposeEmail(String recipient, String subject, String body,
                                           String requestedName1, String html1,
                                           String requestedName2, String html2) {
        File directory = new File(getCacheDir(), "shared-pdf");
        if (!directory.exists() && !directory.mkdirs()) {
            Toast.makeText(this, "PDF-Ordner konnte nicht erstellt werden.", Toast.LENGTH_LONG).show();
            return;
        }
        Toast.makeText(this, "Auftragsbestätigung und Rechnung werden erstellt …", Toast.LENGTH_SHORT).show();
        createPdfFile(directory, requestedName1, html1, new PdfReadyCallback() {
            @Override public void onReady(File firstPdf) {
                createPdfFile(directory, requestedName2, html2, new PdfReadyCallback() {
                    @Override public void onReady(File secondPdf) {
                        sharePdfsEmail(firstPdf, secondPdf, recipient, subject, body);
                    }
                    @Override public void onError(Exception error) {
                        if (firstPdf.exists()) firstPdf.delete();
                        showPdfCreationError(error);
                    }
                });
            }
            @Override public void onError(Exception error) { showPdfCreationError(error); }
        });
    }

    private void createPdfFile(File directory, String requestedName, String html, PdfReadyCallback callback) {
        String cleanName = safeFileName(requestedName == null ? "SehVia-Dokument.pdf" : requestedName);
        if (!cleanName.toLowerCase().endsWith(".pdf")) cleanName += ".pdf";
        // Keep the requested name as the visible attachment name, but never let two concurrent
        // generations truncate the same physical cache file.
        File pdf = new File(directory, UUID.randomUUID().toString() + "--" + cleanName);
        boolean a5Landscape = html != null
            && html.replaceAll("\\s+", "").toLowerCase(java.util.Locale.ROOT).contains("size:a5landscape");
        WebView pdfView = new WebView(this);
        pdfView.setAlpha(0.01f);
        pdfView.setBackgroundColor(android.graphics.Color.WHITE);
        int renderWidth = 794;
        int renderHeight = a5Landscape ? 559 : 1123;
        rootView.addView(pdfView, 0, new FrameLayout.LayoutParams(renderWidth, renderHeight));
        WebSettings settings = pdfView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDefaultTextEncodingName("utf-8");
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        settings.setTextZoom(100);
        settings.setLayoutAlgorithm(WebSettings.LayoutAlgorithm.NORMAL);
        PdfGenerationState state = new PdfGenerationState(pdfView, pdf, callback, a5Landscape);
        activePdfGenerations.add(state);
        pdfView.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView view, String url) {
                if (state.waitStarted.compareAndSet(false, true)) waitForPdfImages(state, 0);
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    state.finish(new IllegalStateException(
                        "HTML konnte nicht geladen werden: " + String.valueOf(error.getDescription())));
                }
            }
        });
        String source = html == null ? "<html><head></head><body>SehVia-Dokument</body></html>" : html;
        pdfView.loadDataWithBaseURL("file:///android_asset/www/", source, "text/html", "UTF-8", null);
    }

    private void waitForPdfImages(PdfGenerationState state, int attempt) {
        if (state.completed.get()) return;
        state.view.evaluateJavascript(
            "(function(){if(document.readyState!=='complete')return false;"
                + "var a=[].slice.call(document.images);"
                + "var imagesReady=a.every(function(i){return i.complete&&i.naturalWidth>0;});"
                + "var fontsReady=!document.fonts||document.fonts.status==='loaded';"
                + "return imagesReady&&fontsReady;})()",
            ready -> {
                if (state.completed.get()) return;
                if (!"true".equals(ready) && attempt < 60) {
                    state.view.postDelayed(() -> waitForPdfImages(state, attempt + 1), 150);
                    return;
                }
                if (!"true".equals(ready)) {
                    state.finish(new IllegalStateException(
                        "Bilder oder Schriften wurden nicht vollständig geladen."));
                    return;
                }
                state.view.postDelayed(() -> renderPdfFile(state), 120);
            });
    }

    private void renderPdfFile(PdfGenerationState state) {
        if (!state.renderStarted.compareAndSet(false, true) || state.completed.get()) return;
        try {
            state.view.measure(
                android.view.View.MeasureSpec.makeMeasureSpec(794, android.view.View.MeasureSpec.EXACTLY),
                android.view.View.MeasureSpec.makeMeasureSpec(
                    state.a5Landscape ? 559 : 1123, android.view.View.MeasureSpec.EXACTLY));
            state.view.layout(0, 0, 794, state.a5Landscape ? 559 : 1123);
            state.destination = ParcelFileDescriptor.open(
                state.pdf,
                ParcelFileDescriptor.MODE_CREATE
                    | ParcelFileDescriptor.MODE_TRUNCATE
                    | ParcelFileDescriptor.MODE_WRITE_ONLY);
            state.outputOpened = true;
            PrintAttributes attributes = createDocumentPrintAttributes(state.a5Landscape, false, false);
            PrintDocumentAdapter adapter = state.view.createPrintDocumentAdapter(state.pdf.getName());
            state.session = SehViaPdfWriter.write(adapter, attributes, state.destination,
                new SehViaPdfWriter.ResultCallback() {
                    @Override public void onSuccess() { state.finish(null); }

                    @Override public void onError(Exception error) { state.finish(error); }
                });
        } catch (Exception error) {
            state.finish(error);
        }
    }

    private final class PdfGenerationState {
        final WebView view;
        final File pdf;
        final PdfReadyCallback callback;
        final boolean a5Landscape;
        final AtomicBoolean waitStarted = new AtomicBoolean(false);
        final AtomicBoolean renderStarted = new AtomicBoolean(false);
        final AtomicBoolean completed = new AtomicBoolean(false);
        ParcelFileDescriptor destination;
        SehViaPdfWriter.WriteSession session;
        boolean outputOpened;

        PdfGenerationState(WebView view, File pdf, PdfReadyCallback callback, boolean a5Landscape) {
            this.view = view;
            this.pdf = pdf;
            this.callback = callback;
            this.a5Landscape = a5Landscape;
        }

        void finish(Exception error) {
            runOnUiThread(() -> finishOnUiThread(error));
        }

        void finishOnUiThread(Exception error) {
            if (!completed.compareAndSet(false, true)) return;
            Exception resultError = error;
            if (destination != null) {
                try { destination.close(); }
                catch (Exception closeError) { if (resultError == null) resultError = closeError; }
                destination = null;
            }
            activePdfGenerations.remove(this);
            try {
                rootView.removeView(view);
                view.stopLoading();
                view.setWebViewClient(null);
                view.destroy();
            } catch (Exception cleanupError) {
                if (resultError == null) resultError = cleanupError;
            }
            if (resultError == null && (!pdf.isFile() || pdf.length() == 0L)) {
                resultError = new IllegalStateException("PDF-Ausgabe ist leer.");
            }
            if (resultError != null) {
                if (outputOpened && pdf.exists()) pdf.delete();
                callback.onError(resultError);
            } else {
                callback.onReady(pdf);
            }
        }

        void cancelForActivityShutdown() {
            if (session != null) {
                // The writer waits briefly for WebView to acknowledge cancellation before it
                // closes the descriptor and lets this state destroy the view.
                session.cancel();
            } else {
                finishOnUiThread(new IllegalStateException("PDF-Erstellung wurde beendet."));
            }
        }
    }

    private void showPdfCreationError(Exception error) {
        Toast.makeText(this, "PDF konnte nicht erstellt werden: " + error.getClass().getSimpleName(), Toast.LENGTH_LONG).show();
    }

    private void sharePdfsEmail(File firstPdf, File secondPdf, String recipient, String subject, String body) {
        try {
            Uri first = Uri.parse("content://de.sehvia.optik.pdfprovider/" + Uri.encode(firstPdf.getName()));
            Uri second = Uri.parse("content://de.sehvia.optik.pdfprovider/" + Uri.encode(secondPdf.getName()));
            String firstDisplayName = sharedPdfDisplayName(firstPdf);
            ArrayList<Uri> attachments = new ArrayList<>();
            attachments.add(first);
            attachments.add(second);
            Intent intent = new Intent(Intent.ACTION_SEND_MULTIPLE);
            intent.setType("application/pdf");
            intent.putExtra(Intent.EXTRA_EMAIL, new String[]{recipient == null ? "" : recipient});
            intent.putExtra(Intent.EXTRA_SUBJECT, subject == null ? "" : subject);
            intent.putExtra(Intent.EXTRA_TEXT, body == null ? "" : body);
            intent.putParcelableArrayListExtra(Intent.EXTRA_STREAM, attachments);
            ClipData clipData = ClipData.newUri(getContentResolver(), firstDisplayName, first);
            clipData.addItem(new ClipData.Item(second));
            intent.setClipData(clipData);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            List<ResolveInfo> targets = getPackageManager().queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY);
            for (ResolveInfo target : targets) {
                grantUriPermission(target.activityInfo.packageName, first, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                grantUriPermission(target.activityInfo.packageName, second, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            }
            Toast.makeText(this, "Zwei PDFs erstellt – Mail-App wird geöffnet.", Toast.LENGTH_SHORT).show();
            startActivity(Intent.createChooser(intent, "PDF per E-Mail senden"));
        } catch (Exception error) {
            Toast.makeText(this, "Keine E-Mail-App für den PDF-Versand verfügbar.", Toast.LENGTH_LONG).show();
        }
    }

    private void sharePdfEmail(File pdf, String recipient, String subject, String body) {
        try {
            Uri attachment = Uri.parse("content://de.sehvia.optik.pdfprovider/" + Uri.encode(pdf.getName()));
            String displayName = sharedPdfDisplayName(pdf);
            Intent intent = new Intent(Intent.ACTION_SEND);
            intent.setType("application/pdf");
            intent.putExtra(Intent.EXTRA_EMAIL, new String[]{recipient == null ? "" : recipient});
            intent.putExtra(Intent.EXTRA_SUBJECT, subject == null ? "" : subject);
            intent.putExtra(Intent.EXTRA_TEXT, body == null ? "" : body);
            intent.putExtra(Intent.EXTRA_STREAM, attachment);
            intent.setClipData(ClipData.newUri(getContentResolver(), displayName, attachment));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            List<ResolveInfo> targets = getPackageManager().queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY);
            for (ResolveInfo target : targets) {
                grantUriPermission(target.activityInfo.packageName, attachment, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            }
            Toast.makeText(this, "PDF erstellt – Mail-App wird geöffnet.", Toast.LENGTH_SHORT).show();
            startActivity(Intent.createChooser(intent, "PDF per E-Mail senden"));
        } catch (Exception error) {
            Toast.makeText(this, "Keine E-Mail-App für den PDF-Versand verfügbar.", Toast.LENGTH_LONG).show();
        }
    }

    private void beginSpeechRecognition() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MICROPHONE_PERMISSION_REQUEST);
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            sendSpeechError("Auf diesem Gerät ist kein Android-Spracherkennungsdienst verfügbar.");
            return;
        }
        speechShouldContinue = true;
        if (speechRecognizer == null) {
            speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this);
            speechRecognizer.setRecognitionListener(new RecognitionListener() {
                public void onReadyForSpeech(Bundle params) { sendSpeechCycleStart(); sendSpeechStatus("Mikrofon hört zu."); }
                public void onBeginningOfSpeech() {}
                public void onRmsChanged(float rmsdB) {}
                public void onBufferReceived(byte[] buffer) {}
                public void onEndOfSpeech() {}
                public void onError(int error) {
                    if (!speechShouldContinue) return;
                    if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                        speechShouldContinue = false;
                        sendSpeechError("Mikrofonzugriff wurde nicht erlaubt.");
                    } else {
                        int delay = (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) ? 80
                            : (error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT) ? 1200 : 300;
                        webView.postDelayed(() -> startRecognizerIntent(), delay);
                    }
                }
                public void onResults(Bundle results) {
                    ArrayList<String> matches = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if (matches != null && !matches.isEmpty()) sendSpeechResult(matches.get(0));
                    if (speechShouldContinue) webView.postDelayed(() -> startRecognizerIntent(), 60);
                }
                public void onPartialResults(Bundle partialResults) {
                    if (partialResults == null) return;
                    ArrayList<String> matches = partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if (matches != null && !matches.isEmpty()) sendSpeechPartialResult(matches.get(0));
                }
                public void onEvent(int eventType, Bundle params) {}
            });
        }
        startRecognizerIntent();
    }

    private void startRecognizerIntent() {
        if (!speechShouldContinue || speechRecognizer == null) return;
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "de-DE");
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5);
        intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        try { speechRecognizer.startListening(intent); }
        catch (Exception error) { sendSpeechError("Spracherkennung konnte nicht gestartet werden."); }
    }

    private void stopSpeechRecognition() {
        speechShouldContinue = false;
        if (speechRecognizer != null) {
            speechRecognizer.stopListening();
            speechRecognizer.cancel();
        }
        sendSpeechStatus("Mikrofon aus.");
    }

    private void sendSpeechResult(String text) {
        webView.evaluateJavascript("window.sehviaNativeSpeechResult(" + org.json.JSONObject.quote(text) + ")", null);
    }

    private void sendSpeechCycleStart() {
        webView.evaluateJavascript("window.sehviaNativeSpeechCycleStart&&window.sehviaNativeSpeechCycleStart()", null);
    }

    private void sendSpeechPartialResult(String text) {
        webView.evaluateJavascript("window.sehviaNativeSpeechPartialResult&&window.sehviaNativeSpeechPartialResult(" + org.json.JSONObject.quote(text) + ")", null);
    }

    private void sendSpeechStatus(String text) {
        webView.evaluateJavascript("window.sehviaNativeSpeechStatus(" + org.json.JSONObject.quote(text) + ")", null);
    }

    private void sendSpeechError(String text) {
        webView.evaluateJavascript("window.sehviaNativeSpeechError(" + org.json.JSONObject.quote(text) + ")", null);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != MICROPHONE_PERMISSION_REQUEST) return;
        if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) beginSpeechRecognition();
        else sendSpeechError("Mikrofonzugriff wurde nicht erlaubt. Du kannst ihn in den Android-App-Einstellungen freigeben.");
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);

        if (requestCode == OPEN_BACKUP_DOCUMENT_REQUEST) {
            if (backupFileCallback != null) {
                backupFileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
                backupFileCallback = null;
            }
            return;
        }
        if (requestCode == CREATE_DOCUMENT_REQUEST) {
            completeLegacyTextSave(resultCode, data);
            return;
        }
        if (requestCode != CREATE_RECOVERY_DOCUMENT_REQUEST) return;
        PendingTextSave pending = readPendingTextSave();
        if (pending == null) {
            if (resultCode == RESULT_OK) showTextSaveError(
                "Der vorbereitete Export konnte nach der Rückkehr aus dem Dateidialog nicht gefunden werden. Die Zieldatei wurde nicht beschrieben.");
            return;
        }
        boolean saved = false;
        String message = "Speichern wurde abgebrochen.";
        if (resultCode == RESULT_OK && data != null && data.getData() != null) {
            try {
                copyPendingTextSave(pending, data.getData());
                saved = true;
                message = "";
                Toast.makeText(this, "Datei gespeichert: " + pending.fileName, Toast.LENGTH_LONG).show();
            } catch (Exception error) {
                message = error.getMessage() == null ? "Die Datei konnte nicht gespeichert werden." : error.getMessage();
                if (pending.requestId.isEmpty()) showTextSaveError(message);
            }
        } else if (resultCode == RESULT_OK) {
            message = "Der ausgewählte Speicherort hat keine gültige Datei zurückgegeben.";
        }
        completePendingTextSave(pending, saved, message);
    }

    private void beginSaveText(String requestId, String fileName, String mimeType, String content) {
        runOnUiThread(() -> {
            String normalizedRequestId = requestId == null ? "" : requestId.trim();
            PendingTextSave stale = readPendingTextSave();
            if (stale != null) completePendingTextSave(stale, false,
                "Der vorherige Speichervorgang wurde durch einen neuen Export ersetzt.");
            PendingTextSave pending;
            try {
                pending = stageTextSave(normalizedRequestId, fileName, mimeType, content);
            } catch (Exception error) {
                String message = error.getMessage() == null
                    ? "Die Rettungsdatei konnte nicht sicher vorbereitet werden."
                    : error.getMessage();
                if (normalizedRequestId.isEmpty()) showTextSaveError(message);
                else sendSaveTextResult(normalizedRequestId, false, message);
                return;
            }
            try {
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType(pending.mimeType.split(";")[0]);
                intent.putExtra(Intent.EXTRA_TITLE, pending.fileName);
                startActivityForResult(intent, CREATE_RECOVERY_DOCUMENT_REQUEST);
            } catch (Exception error) {
                String message = error.getMessage() == null
                    ? "Auf diesem Gerät ist kein geeigneter Dateidialog verfügbar."
                    : error.getMessage();
                if (pending.requestId.isEmpty()) showTextSaveError(message);
                completePendingTextSave(pending, false, message);
            }
        });
    }

    private void beginLegacySaveText(String fileName, String mimeType, String content) {
        runOnUiThread(() -> {
            legacyPendingFileName = safeFileName(fileName);
            legacyPendingMimeType = mimeType == null || mimeType.isEmpty() ? "text/plain" : mimeType;
            legacyPendingContent = content == null ? "" : content;
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(legacyPendingMimeType.split(";")[0]);
            intent.putExtra(Intent.EXTRA_TITLE, legacyPendingFileName);
            startActivityForResult(intent, CREATE_DOCUMENT_REQUEST);
        });
    }

    private void completeLegacyTextSave(int resultCode, Intent data) {
        if (resultCode == RESULT_OK && data != null && data.getData() != null) {
            try (OutputStream output = getContentResolver().openOutputStream(data.getData())) {
                if (output == null) throw new IllegalStateException("Kein Dateizugriff");
                output.write((legacyPendingContent == null ? "" : legacyPendingContent).getBytes(StandardCharsets.UTF_8));
                output.flush();
                Toast.makeText(this, "Datei gespeichert: " + legacyPendingFileName, Toast.LENGTH_LONG).show();
            } catch (Exception error) {
                String message = error.getMessage() == null ? "Die Datei konnte nicht gespeichert werden." : error.getMessage();
                showTextSaveError(message);
            }
        }
        legacyPendingFileName = null;
        legacyPendingMimeType = null;
        legacyPendingContent = null;
    }

    private void sendSaveTextResult(String requestId, boolean saved, String message) {
        if (requestId == null || requestId.isEmpty()) return;
        org.json.JSONObject result = new org.json.JSONObject();
        try {
            result.put("token", UUID.randomUUID().toString());
            result.put("requestId", requestId);
            result.put("saved", saved);
            result.put("message", message == null ? "" : message);
        } catch (org.json.JSONException error) {
            return;
        }
        if (!textSavePreferences().edit().putString(TEXT_SAVE_RESULT_KEY, result.toString()).commit()) return;
        deliverPersistedTextSaveResult();
    }

    private PendingTextSave stageTextSave(String requestId, String fileName, String mimeType, String content) throws Exception {
        byte[] bytes = (content == null ? "" : content).getBytes(StandardCharsets.UTF_8);
        if (bytes.length == 0) throw new IllegalArgumentException(
            "Die zu speichernde Datei enthält keine Daten und wurde deshalb nicht angelegt.");
        File directory = textSaveDirectory();
        File temporary = File.createTempFile("sehvia-text-", ".pending", directory);
        boolean persisted = false;
        try {
            try (FileOutputStream output = new FileOutputStream(temporary, false)) {
                output.write(bytes);
                output.flush();
                output.getFD().sync();
            }
            PendingTextSave pending = new PendingTextSave(
                requestId,
                safeFileName(fileName),
                mimeType == null || mimeType.isEmpty() ? "text/plain" : mimeType,
                temporary.getCanonicalPath(),
                bytes.length,
                sha256(bytes),
                System.currentTimeMillis()
            );
            if (!textSavePreferences().edit().putString(TEXT_SAVE_PENDING_KEY, pending.toJson().toString()).commit()) {
                throw new IllegalStateException("Der vorbereitete Export konnte nicht dauerhaft vorgemerkt werden.");
            }
            persisted = true;
            return pending;
        } finally {
            if (!persisted && temporary.exists()) temporary.delete();
        }
    }

    private void copyPendingTextSave(PendingTextSave pending, Uri target) throws Exception {
        File source = validatedPendingTextSaveFile(pending);
        if (!source.isFile() || source.length() <= 0) throw new IllegalStateException(
            "Die vorbereitete Rettungsdatei fehlt oder ist leer. Die Zieldatei wurde nicht beschrieben.");
        if (source.length() != pending.byteLength) throw new IllegalStateException(
            "Die vorbereitete Rettungsdatei ist unvollständig. Die Zieldatei wurde nicht beschrieben.");
        if (!pending.sha256.equals(sha256(source))) throw new IllegalStateException(
            "Die Prüfsumme der vorbereiteten Rettungsdatei stimmt nicht. Die Zieldatei wurde nicht beschrieben.");
        long written = 0;
        try (FileInputStream input = new FileInputStream(source);
             OutputStream output = getContentResolver().openOutputStream(target, "wt")) {
            if (output == null) throw new IllegalStateException("Kein Schreibzugriff auf die ausgewählte Datei.");
            byte[] buffer = new byte[32768];
            int count;
            while ((count = input.read(buffer)) != -1) {
                output.write(buffer, 0, count);
                written += count;
            }
            output.flush();
        }
        if (written <= 0 || written != pending.byteLength) throw new IllegalStateException(
            "Die Rettungsdatei wurde nicht vollständig geschrieben.");
    }

    private void completePendingTextSave(PendingTextSave pending, boolean saved, String message) {
        SharedPreferences preferences = textSavePreferences();
        SharedPreferences.Editor editor = preferences.edit().remove(TEXT_SAVE_PENDING_KEY);
        if (!pending.requestId.isEmpty()) {
            org.json.JSONObject result = new org.json.JSONObject();
            try {
                result.put("token", UUID.randomUUID().toString());
                result.put("requestId", pending.requestId);
                result.put("saved", saved);
                result.put("message", message == null ? "" : message);
                editor.putString(TEXT_SAVE_RESULT_KEY, result.toString());
            } catch (org.json.JSONException ignored) {}
        }
        boolean committed = editor.commit();
        cleanupPendingTextSave(pending);
        if (committed && !pending.requestId.isEmpty()) deliverPersistedTextSaveResult();
    }

    private void deliverPersistedTextSaveResult() {
        if (textSaveResultDeliveryInFlight || webView == null) return;
        SharedPreferences preferences = textSavePreferences();
        final String raw = preferences.getString(TEXT_SAVE_RESULT_KEY, null);
        if (raw == null || raw.isEmpty()) return;
        final String requestId;
        final boolean saved;
        final String message;
        try {
            org.json.JSONObject result = new org.json.JSONObject(raw);
            requestId = result.optString("requestId", "");
            saved = result.optBoolean("saved", false);
            message = result.optString("message", "");
        } catch (org.json.JSONException error) {
            preferences.edit().remove(TEXT_SAVE_RESULT_KEY).commit();
            return;
        }
        if (requestId.isEmpty()) {
            preferences.edit().remove(TEXT_SAVE_RESULT_KEY).commit();
            return;
        }
        textSaveResultDeliveryInFlight = true;
        String script = "(function(){try{var callback=window.sehviaNativeSaveTextResult;"
            + "if(typeof callback!=='function')return 'pending';callback("
            + org.json.JSONObject.quote(requestId) + "," + (saved ? "true" : "false") + ","
            + org.json.JSONObject.quote(message) + ");return 'delivered';}catch(error){return 'pending';}})()";
        webView.evaluateJavascript(script, value -> {
            textSaveResultDeliveryInFlight = false;
            if (!"\"delivered\"".equals(value)) return;
            String current = preferences.getString(TEXT_SAVE_RESULT_KEY, null);
            if (raw.equals(current)) preferences.edit().remove(TEXT_SAVE_RESULT_KEY).commit();
        });
    }

    private PendingTextSave readPendingTextSave() {
        String raw = textSavePreferences().getString(TEXT_SAVE_PENDING_KEY, null);
        if (raw == null || raw.isEmpty()) return null;
        try {
            return PendingTextSave.fromJson(new org.json.JSONObject(raw));
        } catch (Exception error) {
            textSavePreferences().edit().remove(TEXT_SAVE_PENDING_KEY).commit();
            return null;
        }
    }

    private void expireStalePendingTextSave() {
        PendingTextSave pending = readPendingTextSave();
        if (pending == null) return;
        long age = System.currentTimeMillis() - pending.createdAt;
        if (pending.createdAt > 0 && (age < 0 || age < TEXT_SAVE_TIMEOUT_MILLIS)) return;
        completePendingTextSave(pending, false,
            "Der Dateidialog hat den vorbereiteten Export nicht innerhalb von fünf Minuten abgeschlossen. Bitte erneut exportieren.");
    }

    private SharedPreferences textSavePreferences() {
        return getSharedPreferences(TEXT_SAVE_PREFERENCES, MODE_PRIVATE);
    }

    private File textSaveDirectory() throws Exception {
        File directory = new File(getFilesDir(), TEXT_SAVE_DIRECTORY);
        if (!directory.exists() && !directory.mkdirs()) throw new IllegalStateException(
            "Der private Ordner für den sicheren Export konnte nicht erstellt werden.");
        return directory.getCanonicalFile();
    }

    private File validatedPendingTextSaveFile(PendingTextSave pending) throws Exception {
        File directory = textSaveDirectory();
        File source = new File(pending.filePath).getCanonicalFile();
        String root = directory.getCanonicalPath() + File.separator;
        if (!source.getCanonicalPath().startsWith(root)) throw new SecurityException(
            "Der vorgemerkte Exportpfad ist ungültig.");
        return source;
    }

    private void cleanupPendingTextSave(PendingTextSave pending) {
        try {
            File source = validatedPendingTextSaveFile(pending);
            if (source.exists()) source.delete();
        } catch (Exception ignored) {}
    }

    private String sha256(byte[] bytes) throws Exception {
        return hex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }

    private String sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (FileInputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[32768];
            int count;
            while ((count = input.read(buffer)) != -1) digest.update(buffer, 0, count);
        }
        return hex(digest.digest());
    }

    private String hex(byte[] bytes) {
        StringBuilder output = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) output.append(String.format(java.util.Locale.ROOT, "%02x", value & 0xff));
        return output.toString();
    }

    private void showTextSaveError(String message) {
        new AlertDialog.Builder(this).setTitle("Speichern nicht möglich")
            .setMessage(message).setPositiveButton("OK", null).show();
    }

    private static final class PendingTextSave {
        final String requestId;
        final String fileName;
        final String mimeType;
        final String filePath;
        final long byteLength;
        final String sha256;
        final long createdAt;

        PendingTextSave(String requestId, String fileName, String mimeType, String filePath, long byteLength, String sha256, long createdAt) {
            this.requestId = requestId == null ? "" : requestId;
            this.fileName = fileName == null ? "sehvia-export.txt" : fileName;
            this.mimeType = mimeType == null || mimeType.isEmpty() ? "text/plain" : mimeType;
            this.filePath = filePath == null ? "" : filePath;
            this.byteLength = byteLength;
            this.sha256 = sha256 == null ? "" : sha256;
            this.createdAt = createdAt;
        }

        org.json.JSONObject toJson() throws org.json.JSONException {
            org.json.JSONObject value = new org.json.JSONObject();
            value.put("requestId", requestId);
            value.put("fileName", fileName);
            value.put("mimeType", mimeType);
            value.put("filePath", filePath);
            value.put("byteLength", byteLength);
            value.put("sha256", sha256);
            value.put("createdAt", createdAt);
            return value;
        }

        static PendingTextSave fromJson(org.json.JSONObject value) {
            return new PendingTextSave(
                value.optString("requestId", ""),
                value.optString("fileName", "sehvia-export.txt"),
                value.optString("mimeType", "text/plain"),
                value.optString("filePath", ""),
                value.optLong("byteLength", 0),
                value.optString("sha256", ""),
                value.optLong("createdAt", 0)
            );
        }
    }

    private String safeFileName(String name) {
        String value = name == null ? "sehvia-export.txt" : name.replaceAll("[\\\\/:*?\"<>|]", "-");
        return value.trim().isEmpty() ? "sehvia-export.txt" : value;
    }

    private String sharedPdfDisplayName(File pdf) {
        String name = pdf == null ? "SehVia-Dokument.pdf" : pdf.getName();
        int separator = name.indexOf("--");
        if (separator == 36 && separator + 2 < name.length()) {
            try {
                UUID.fromString(name.substring(0, separator));
                return name.substring(separator + 2);
            } catch (IllegalArgumentException ignored) {}
        }
        return name;
    }

    @Override
    public void onBackPressed() {
        if (visionFullscreen) {
            visionFullscreen = false;
            getWindow().getDecorView().setSystemUiVisibility(android.view.View.SYSTEM_UI_FLAG_VISIBLE);
            webView.evaluateJavascript("window.sehviaExitVisionFullscreen()", null);
            return;
        }
        webView.evaluateJavascript(
            "Boolean(window.sehviaHandleAndroidBack && window.sehviaHandleAndroidBack())",
            handled -> {
                if ("true".equalsIgnoreCase(String.valueOf(handled).replace("\"", "").trim())) return;
                if (webView.canGoBack()) webView.goBack();
                else MainActivity.super.onBackPressed();
            }
        );
    }

    @Override
    protected void onDestroy() {
        for (PdfGenerationState state : new ArrayList<>(activePdfGenerations)) {
            state.cancelForActivityShutdown();
        }
        stopSpeechRecognition();
        if (speechRecognizer != null) speechRecognizer.destroy();
        if (webView != null) webView.destroy();
        super.onDestroy();
    }
}
