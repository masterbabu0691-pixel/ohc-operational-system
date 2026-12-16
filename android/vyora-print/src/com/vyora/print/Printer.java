package com.vyora.print;

import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import android.content.SharedPreferences;

import java.io.IOException;
import java.io.OutputStream;
import java.util.UUID;

/** Sends ESC/POS bytes to the chosen Bluetooth printer (Serial Port Profile). Keeps the connection open for speed. */
final class Printer {
    private static final UUID SPP = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static BluetoothSocket socket;
    private static String socketMac;

    private Printer() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("vyora_print", Context.MODE_PRIVATE);
    }

    static String mac(Context c) {
        return prefs(c).getString("mac", null);
    }

    static String name(Context c) {
        return prefs(c).getString("name", null);
    }

    static void choose(Context c, String mac, String name) {
        prefs(c).edit().putString("mac", mac).putString("name", name).apply();
        close();
    }

    static synchronized void send(Context c, byte[] data) throws Exception {
        String mac = mac(c);
        if (mac == null) throw new Exception("No printer chosen - open Vyora Print and choose the printer.");
        for (int attempt = 0; attempt < 2; attempt++) {
            try {
                if (socket == null || !mac.equals(socketMac) || !socket.isConnected()) {
                    close();
                    BluetoothAdapter a = BluetoothAdapter.getDefaultAdapter();
                    if (a == null || !a.isEnabled()) throw new Exception("Bluetooth is off.");
                    // Android 12+: cancelDiscovery needs the "scan" permission, which we do not ask for (owner phone 16-12).
                    // Nothing is searching anyway, so it is only tried when allowed.
                    try {
                        a.cancelDiscovery();
                    } catch (SecurityException ignored) {
                    }
                    BluetoothDevice d = a.getRemoteDevice(mac);
                    BluetoothSocket s;
                    try {
                        s = d.createRfcommSocketToServiceRecord(SPP);
                        s.connect();
                    } catch (IOException e) {
                        s = d.createInsecureRfcommSocketToServiceRecord(SPP);
                        s.connect();
                    }
                    socket = s;
                    socketMac = mac;
                }
                OutputStream o = socket.getOutputStream();
                o.write(data);
                o.flush();
                return;
            } catch (SecurityException e) {
                close();
                throw new Exception("Allow \"Nearby devices\" for Vyora Print (phone Settings > Apps > Vyora Print > Permissions).");
            } catch (IOException e) {
                close();
                if (attempt == 1) throw new Exception("Printer not reachable - is it on and near the phone?");
            }
        }
    }

    static synchronized void close() {
        try {
            if (socket != null) socket.close();
        } catch (Exception ignored) {
        }
        socket = null;
        socketMac = null;
    }

    /** A short test slip. */
    static byte[] testSlip() {
        String t = "\u001b@\u001ba\u0001\u001bE\u0001VYORA PRINT\u001bE\u0000\nTest print OK\n\n\n\u001dVB\u0000";
        byte[] b = new byte[t.length()];
        for (int i = 0; i < t.length(); i++) b[i] = (byte) t.charAt(i);
        return b;
    }
}
