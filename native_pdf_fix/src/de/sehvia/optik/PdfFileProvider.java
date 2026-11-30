package de.sehvia.optik;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.util.UUID;

public class PdfFileProvider extends ContentProvider {
    @Override public boolean onCreate() { return true; }

    private File resolve(Uri uri) throws FileNotFoundException {
        String name = uri.getLastPathSegment();
        if (name == null) throw new FileNotFoundException();
        name = Uri.decode(name).replaceAll("[\\\\/:*?\"<>|]", "-");
        File file = new File(new File(getContext().getCacheDir(), "shared-pdf"), name);
        if (!file.exists()) throw new FileNotFoundException(name);
        return file;
    }

    @Override public String getType(Uri uri) { return uri.getLastPathSegment() != null && uri.getLastPathSegment().toLowerCase().endsWith(".json") ? "application/json" : "application/pdf"; }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        return ParcelFileDescriptor.open(resolve(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        try {
            File file = resolve(uri);
            MatrixCursor cursor = new MatrixCursor(new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE});
            cursor.addRow(new Object[]{displayName(file), file.length()});
            return cursor;
        } catch (Exception error) { return null; }
    }

    private String displayName(File file) {
        String name = file.getName();
        int separator = name.indexOf("--");
        if (separator == 36 && separator + 2 < name.length()) {
            try {
                UUID.fromString(name.substring(0, separator));
                return name.substring(separator + 2);
            } catch (IllegalArgumentException ignored) {}
        }
        return name;
    }

    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String selection, String[] selectionArgs) { return 0; }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) { return 0; }
}
