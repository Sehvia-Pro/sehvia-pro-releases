package android.print;

import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;

import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Narrow package bridge for the Android SDK's hidden callback constructors.
 * The runtime constructors are public but are intentionally package-scoped in android.jar.
 */
public final class SehViaPdfWriter {
    private static final long PHASE_TIMEOUT_MILLIS = 55_000L;
    private static final long CANCELLATION_GRACE_MILLIS = 2_000L;

    public interface ResultCallback {
        void onSuccess();
        void onError(Exception error);
    }

    public static final class WriteSession {
        private final PrintDocumentAdapter adapter;
        private final ResultCallback callback;
        private final Handler mainHandler = new Handler(Looper.getMainLooper());
        private final CancellationSignal layoutCancellation = new CancellationSignal();
        private final CancellationSignal writeCancellation = new CancellationSignal();
        private final AtomicBoolean completed = new AtomicBoolean(false);
        private final Runnable phaseTimeout = new Runnable() {
            @Override public void run() {
                cancelOnMain(new IllegalStateException(
                    timeoutPhase + " hat das Zeitlimit überschritten."));
            }
        };
        private final Runnable cancellationFallback = new Runnable() {
            @Override public void run() {
                completeOnMain(cancellationError != null
                    ? cancellationError
                    : new IllegalStateException("PDF-Ausgabe wurde abgebrochen."));
            }
        };
        private boolean adapterStarted;
        private boolean layoutPending;
        private boolean writePending;
        private boolean cancellationRequested;
        private String timeoutPhase = "PDF-Erstellung";
        private Exception cancellationError;

        private WriteSession(PrintDocumentAdapter adapter, ResultCallback callback) {
            this.adapter = adapter;
            this.callback = callback;
        }

        private void start(PrintAttributes attributes, ParcelFileDescriptor destination) {
            // Always enqueue the first adapter call. This makes write() return its session before
            // a synchronous WebView callback can complete the whole lifecycle.
            mainHandler.post(() -> startOnMain(attributes, destination));
        }

        private void startOnMain(PrintAttributes attributes, ParcelFileDescriptor destination) {
            if (completed.get()) return;
            try {
                adapterStarted = true;
                adapter.onStart();
                if (cancellationRequested) {
                    completeOnMain(cancellationError);
                    return;
                }
                layoutPending = true;
                armPhaseTimeout("PDF-Layout");
                Bundle extras = new Bundle();
                extras.putBoolean(PrintDocumentAdapter.EXTRA_PRINT_PREVIEW, false);
                adapter.onLayout(null, attributes, layoutCancellation,
                    new PrintDocumentAdapter.LayoutResultCallback() {
                        @Override public void onLayoutFinished(PrintDocumentInfo info, boolean changed) {
                            postToMain(() -> handleLayoutFinished(info, destination));
                        }

                        @Override public void onLayoutFailed(CharSequence error) {
                            postToMain(() -> handleLayoutFailure(new IllegalStateException(
                                message("PDF-Layout fehlgeschlagen", error))));
                        }

                        @Override public void onLayoutCancelled() {
                            postToMain(() -> handleLayoutFailure(new IllegalStateException(
                                "PDF-Layout wurde abgebrochen.")));
                        }
                    }, extras);
            } catch (Exception error) {
                layoutPending = false;
                completeOnMain(error);
            }
        }

        private void handleLayoutFinished(PrintDocumentInfo info, ParcelFileDescriptor destination) {
            if (completed.get() || !layoutPending) return;
            layoutPending = false;
            if (cancellationRequested) {
                completeOnMain(cancellationError);
                return;
            }
            if (info == null) {
                completeOnMain(new IllegalStateException(
                    "PDF-Layout lieferte keine Dokumentinformationen."));
                return;
            }
            writeOnMain(destination);
        }

        private void handleLayoutFailure(Exception error) {
            if (completed.get() || !layoutPending) return;
            layoutPending = false;
            completeOnMain(cancellationError != null ? cancellationError : error);
        }

        private void writeOnMain(ParcelFileDescriptor destination) {
            if (completed.get()) return;
            try {
                writePending = true;
                armPhaseTimeout("PDF-Ausgabe");
                adapter.onWrite(new PageRange[]{PageRange.ALL_PAGES}, destination, writeCancellation,
                    new PrintDocumentAdapter.WriteResultCallback() {
                        @Override public void onWriteFinished(PageRange[] pages) {
                            postToMain(() -> handleWriteFinished(pages));
                        }

                        @Override public void onWriteFailed(CharSequence error) {
                            postToMain(() -> handleWriteFailure(new IllegalStateException(
                                message("PDF-Ausgabe fehlgeschlagen", error))));
                        }

                        @Override public void onWriteCancelled() {
                            postToMain(() -> handleWriteFailure(new IllegalStateException(
                                "PDF-Ausgabe wurde abgebrochen.")));
                        }
                    });
            } catch (Exception error) {
                writePending = false;
                completeOnMain(error);
            }
        }

        private void handleWriteFinished(PageRange[] pages) {
            if (completed.get() || !writePending) return;
            writePending = false;
            if (cancellationRequested) {
                completeOnMain(cancellationError);
            } else if (pages == null || pages.length == 0) {
                completeOnMain(new IllegalStateException("PDF-Ausgabe enthält keine Seiten."));
            } else {
                completeOnMain(null);
            }
        }

        private void handleWriteFailure(Exception error) {
            if (completed.get() || !writePending) return;
            writePending = false;
            completeOnMain(cancellationError != null ? cancellationError : error);
        }

        public void cancel() {
            postToMain(() -> cancelOnMain(
                new IllegalStateException("PDF-Ausgabe wurde abgebrochen.")));
        }

        private void cancelOnMain(Exception error) {
            if (completed.get()) return;
            cancellationRequested = true;
            if (cancellationError == null) cancellationError = error;
            mainHandler.removeCallbacks(phaseTimeout);
            if (layoutPending) {
                try { layoutCancellation.cancel(); }
                catch (Exception ignored) {}
            }
            if (writePending) {
                try { writeCancellation.cancel(); }
                catch (Exception ignored) {}
            }

            // Let an in-flight WebView writer acknowledge cancellation before its descriptor and
            // view are closed. A bounded fallback still guarantees cleanup for broken adapters.
            if (layoutPending || writePending) {
                mainHandler.removeCallbacks(cancellationFallback);
                mainHandler.postDelayed(cancellationFallback, CANCELLATION_GRACE_MILLIS);
            } else {
                completeOnMain(cancellationError);
            }
        }

        private void armPhaseTimeout(String phase) {
            timeoutPhase = phase;
            mainHandler.removeCallbacks(phaseTimeout);
            mainHandler.postDelayed(phaseTimeout, PHASE_TIMEOUT_MILLIS);
        }

        private void postToMain(Runnable action) {
            // Posting even from the main thread avoids re-entering onWrite/onFinish while the
            // WebView adapter is still returning from its preceding lifecycle callback.
            mainHandler.post(action);
        }

        private void completeOnMain(Exception error) {
            if (!completed.compareAndSet(false, true)) return;
            mainHandler.removeCallbacks(phaseTimeout);
            mainHandler.removeCallbacks(cancellationFallback);
            layoutPending = false;
            writePending = false;
            Exception resultError = cancellationError != null ? cancellationError : error;
            if (adapterStarted) {
                try { adapter.onFinish(); }
                catch (Exception finishError) { if (resultError == null) resultError = finishError; }
            }
            if (resultError == null) callback.onSuccess();
            else callback.onError(resultError);
        }
    }

    private SehViaPdfWriter() {}

    public static WriteSession write(PrintDocumentAdapter adapter, PrintAttributes attributes,
                                     ParcelFileDescriptor destination, ResultCallback callback) {
        if (adapter == null || attributes == null || destination == null || callback == null) {
            throw new IllegalArgumentException("PDF-Adapterparameter dürfen nicht leer sein.");
        }
        WriteSession session = new WriteSession(adapter, callback);
        session.start(attributes, destination);
        return session;
    }

    private static String message(String prefix, CharSequence detail) {
        return detail == null || detail.length() == 0 ? prefix : prefix + ": " + detail;
    }
}
