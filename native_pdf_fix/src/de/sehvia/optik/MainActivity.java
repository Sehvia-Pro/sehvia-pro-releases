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
import android.os.Bundle;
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
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import android.widget.FrameLayout;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

public class MainActivity extends Activity {
    private static final int CREATE_DOCUMENT_REQUEST = 4012;
    private static final int MICROPHONE_PERMISSION_REQUEST = 4013;
    private static final int CREATE_RECOVERY_DOCUMENT_REQUEST = 4014;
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

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        rootView = new FrameLayout(this);
        webView = new WebView(this);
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
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setUserAgentString(settings.getUserAgentString() + " SehViaAndroid/3.14.18");

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");
        webView.setWebChromeClient(new WebChromeClient());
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
        webView.clearCache(true);
        webView.loadUrl("file:///android_asset/www/index.html?appVersion=3.14.18");
    }

    @Override
    protected void onResume() {
        super.onResume();
        expireStalePendingTextSave();
        if (webView != null) webView.postDelayed(() -> webView.evaluateJavascript(
            "if(window.sehviaAfterNativePrint)window.sehviaAfterNativePrint()", null), 250);
        if (webView != null) webView.postDelayed(() -> deliverPersistedTextSaveResult(), 350);
        if (webView != null) webView.postDelayed(() -> cleanupTemporaryPrintViews(), 1200);
    }

    public final class AndroidBridge {
        @JavascriptInterface
        public void saveText(String fileName, String mimeType, String content) {
            beginLegacySaveText(fileName, mimeType, content);
        }

        @JavascriptInterface
        public void saveTextWithCallback(String requestId, String fileName, String mimeType, String content) {
            beginSaveText(requestId, fileName, mimeType, content);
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
                .setTitle("SehVia").setMessage(message).setPositiveButton("OK", null).show());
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
        final int width = roll57
            ? Math.round(216 * getResources().getDisplayMetrics().density)
            : (a5Portrait ? 559 : 794);
        final int height = roll57 ? 1134 : (a5Landscape ? 559 : (a5Portrait ? 794 : 1123));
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
                waitForPrintImages(view, title, a5Landscape, a5Portrait, roll57, width, height, 0);
            }
        });
        String source = html == null ? "<html><body>SehVia-Dokument</body></html>" : html;
        printView.loadDataWithBaseURL("file:///android_asset/www/", source, "text/html", "UTF-8", null);
    }

    private void waitForPrintImages(WebView view, String title, boolean a5Landscape, boolean a5Portrait, boolean roll57,
                                    int width, int height, int attempt) {
        view.evaluateJavascript(
            "(function(){var a=[].slice.call(document.images);return a.every(function(i){return i.complete&&i.naturalWidth>0;});})()",
            ready -> {
                if (!"true".equals(ready) && attempt < 30) {
                    view.postDelayed(() -> waitForPrintImages(view, title, a5Landscape, a5Portrait, roll57, width, height, attempt + 1), 150);
                    return;
                }
                view.measure(
                    android.view.View.MeasureSpec.makeMeasureSpec(width, android.view.View.MeasureSpec.EXACTLY),
                    android.view.View.MeasureSpec.makeMeasureSpec(height, android.view.View.MeasureSpec.EXACTLY));
                view.layout(0, 0, width, height);
                PrintManager manager = (PrintManager)getSystemService(PRINT_SERVICE);
                PrintAttributes attributes = createDocumentPrintAttributes(a5Landscape, a5Portrait, roll57);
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
        PrintAttributes.Builder attributes = new PrintAttributes.Builder()
            .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
            .setResolution(new PrintAttributes.Resolution("sehvia-document", "SehVia 600 dpi", 600, 600));
        if (roll57) {
            attributes.setMediaSize(new PrintAttributes.MediaSize(
                "sehvia_roll_57_unified", "SehVia Bon 57 mm", 2244, 11811));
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
                public void onReadyForSpeech(Bundle params) { sendSpeechStatus("Mikrofon hört zu · sage „Optik“."); }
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
                        webView.postDelayed(() -> startRecognizerIntent(), 500);
                    }
                }
                public void onResults(Bundle results) {
                    ArrayList<String> matches = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if (matches != null && !matches.isEmpty()) sendSpeechResult(matches.get(0));
                    if (speechShouldContinue) webView.postDelayed(() -> startRecognizerIntent(), 250);
                }
                public void onPartialResults(Bundle partialResults) {}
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
