package com.vyora.print;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/** One-time setup: choose the paired printer, test print. After that this screen is never needed. */
public class MainActivity extends Activity {
    private LinearLayout list;
    private TextView status;

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        ScrollView sv = new ScrollView(this);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(20), dp(24), dp(20), dp(24));
        sv.addView(root);

        TextView title = new TextView(this);
        title.setText("Vyora Print");
        title.setTextSize(26);
        title.setTypeface(null, Typeface.BOLD);
        title.setTextColor(Color.rgb(0, 38, 66));
        root.addView(title);

        TextView help = new TextView(this);
        help.setText("Prints Vyora check-in slips on a Bluetooth thermal printer the moment the UHID is made – nothing opens on screen.\n\n"
                + "1. Turn the printer on and pair it in the phone's Bluetooth settings.\n"
                + "2. Tap the printer below.\n"
                + "3. Tap Test print.\n\n"
                + "That is all. You can close this screen; it keeps working in the background, also after a restart.");
        help.setTextSize(15);
        help.setPadding(0, dp(8), 0, dp(8));
        root.addView(help);

        status = new TextView(this);
        status.setTextSize(16);
        status.setTypeface(null, Typeface.BOLD);
        status.setPadding(0, dp(8), 0, dp(8));
        root.addView(status);

        root.addView(button("Test print", v -> testPrint()));
        root.addView(button("Open Bluetooth settings (pair printer)", v -> startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS))));
        root.addView(button("Keep running in background (battery)", v -> askBattery()));

        TextView head = new TextView(this);
        head.setText("Paired devices – tap your printer:");
        head.setTypeface(null, Typeface.BOLD);
        head.setPadding(0, dp(16), 0, dp(4));
        root.addView(head);

        list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        root.addView(list);
        setContentView(sv);
        askPermissions();
    }

    private Button button(String text, android.view.View.OnClickListener l) {
        Button btn = new Button(this);
        btn.setText(text);
        btn.setAllCaps(false);
        btn.setOnClickListener(l);
        return btn;
    }

    private boolean hasBt() {
        return Build.VERSION.SDK_INT < 31 || checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
    }

    private void askPermissions() {
        if (Build.VERSION.SDK_INT < 23) return;
        List<String> need = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 31 && !hasBt()) need.add(Manifest.permission.BLUETOOTH_CONNECT);
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            need.add(Manifest.permission.POST_NOTIFICATIONS);
        if (!need.isEmpty()) requestPermissions(need.toArray(new String[0]), 1);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] p, int[] r) {
        refresh();
    }

    @Override
    protected void onResume() {
        super.onResume();
        refresh();
    }

    private void askBattery() {
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (Build.VERSION.SDK_INT >= 23 && !pm.isIgnoringBatteryOptimizations(getPackageName())) {
                startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
            } else Toast.makeText(this, "Already allowed.", Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Toast.makeText(this, "Open phone Settings → Apps → Vyora Print → Battery → Unrestricted.", Toast.LENGTH_LONG).show();
        }
    }

    private void refresh() {
        list.removeAllViews();
        if (!hasBt()) {
            status.setText("Allow \"Nearby devices\" for Vyora Print to see the printer.");
            status.setTextColor(Color.rgb(180, 83, 9));
            list.addView(button("Allow Nearby devices", v -> askPermissions()));
            return;
        }
        String name = Printer.name(this);
        status.setText(name == null ? "No printer chosen yet." : "Ready – printer: " + name);
        status.setTextColor(name == null ? Color.rgb(180, 83, 9) : Color.rgb(4, 120, 87));
        if (name != null) {
            try {
                PrintService.start(this);
            } catch (Exception ignored) {
            }
        }
        BluetoothAdapter a = BluetoothAdapter.getDefaultAdapter();
        if (a == null) {
            list.addView(text("This phone has no Bluetooth."));
            return;
        }
        if (!a.isEnabled()) {
            list.addView(text("Bluetooth is off – turn it on."));
            return;
        }
        Set<BluetoothDevice> paired;
        try {
            paired = a.getBondedDevices();
        } catch (SecurityException e) {
            list.addView(text("Allow \"Nearby devices\" first."));
            return;
        }
        if (paired.isEmpty()) list.addView(text("No paired devices – pair the printer in Bluetooth settings."));
        String chosen = Printer.mac(this);
        for (BluetoothDevice d : paired) {
            String label = (d.getName() == null ? d.getAddress() : d.getName()) + (d.getAddress().equals(chosen) ? "   ✓ chosen" : "");
            String devName = d.getName() == null ? d.getAddress() : d.getName();
            list.addView(button(label, v -> {
                Printer.choose(this, d.getAddress(), devName);
                refresh();
                testPrint();
            }));
        }
    }

    private TextView text(String s) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setPadding(0, dp(6), 0, dp(6));
        return t;
    }

    private void testPrint() {
        if (Printer.mac(this) == null) {
            Toast.makeText(this, "Tap your printer in the list first.", Toast.LENGTH_SHORT).show();
            return;
        }
        Toast.makeText(this, "Printing…", Toast.LENGTH_SHORT).show();
        new Thread(() -> {
            String msg;
            try {
                Printer.send(this, Printer.testSlip());
                msg = "Test slip printed.";
            } catch (Exception e) {
                msg = e.getMessage();
            }
            String m = msg;
            runOnUiThread(() -> Toast.makeText(this, m, Toast.LENGTH_LONG).show());
        }).start();
    }
}
