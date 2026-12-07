package com.myvocab.s65probe;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.text.TextUtils;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.text.DateFormat;
import java.util.Date;

public final class ProbeActivity extends Activity {
    private static final int STORAGE_PERMISSION_REQUEST = 1;
    private TextView report;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        ScrollView scroll = new ScrollView(this);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        int padding = Math.round(12 * getResources().getDisplayMetrics().density);
        content.setPadding(padding, padding, padding, padding);
        Button inspect = new Button(this);
        inspect.setText("Check scanner file");
        inspect.setOnClickListener(view -> checkScannerFile());
        report = new TextView(this);
        report.setTextSize(16);
        content.addView(inspect);
        content.addView(report);
        scroll.addView(content);
        setContentView(scroll);
        showReport("Tap above to check shared storage after a stock scan.");
    }

    private void showReport(String scannerStatus) {
        String details = "Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")"
                + "\nModel: " + Build.MODEL + "\nBuild: " + Build.DISPLAY
                + "\nCPU ABI: " + TextUtils.join(", ", Build.SUPPORTED_ABIS)
                + "\n\n" + scannerStatus;
        Intent intent = getIntent();
        if (Intent.ACTION_SEND.equals(intent.getAction()) && "text/plain".equals(intent.getType())) {
            CharSequence sharedText = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (sharedText != null && sharedText.length() > 0) {
                details += "\n\nShared text preview\n" + sharedText.subSequence(0, Math.min(512, sharedText.length()));
            }
        }
        report.setText(details);
    }

    private void checkScannerFile() {
        if (checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.READ_EXTERNAL_STORAGE}, STORAGE_PERMISSION_REQUEST);
            return;
        }
        File scannerFile = new File(Environment.getExternalStorageDirectory(), "ocr.pgm");
        try (FileInputStream input = new FileInputStream(scannerFile)) {
            int first = input.read();
            int second = input.read();
            boolean pgm = first == 'P' && (second == '2' || second == '5');
            showReport("ocr.pgm is readable\nPGM header: " + (pgm ? "yes" : "unrecognized")
                    + "\nSize: " + scannerFile.length() + " bytes\nModified: "
                    + DateFormat.getDateTimeInstance().format(new Date(scannerFile.lastModified())));
        } catch (IOException | SecurityException error) {
            showReport("Could not open ocr.pgm in shared storage. Run a stock scan and check again.");
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == STORAGE_PERMISSION_REQUEST) {
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
                checkScannerFile();
            } else {
                showReport("Storage access was declined. The OS report is still available.");
            }
        }
    }
}
