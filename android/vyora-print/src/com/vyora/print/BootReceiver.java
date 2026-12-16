package com.vyora.print;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Starts the print service again after the phone restarts or the app is updated. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        if (Printer.mac(c) == null) return;
        try {
            PrintService.start(c);
        } catch (Exception ignored) {
        }
    }
}
