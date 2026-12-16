package com.vyora.print;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;


/**
 * Background print service: a tiny web server on this phone only (127.0.0.1:18089). The Vyora reception page sends
 * the slip here (POST /print) and it goes straight to the Bluetooth printer. Nothing opens on screen.
 */
public class PrintService extends Service {
    static final int PORT = SlipServer.PORT;
    private SlipServer server;

    static void start(Context c) {
        Intent i = new Intent(c, PrintService.class);
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i);
        else c.startService(i);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification n = notification();
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
            else startForeground(1, n);
        } catch (Exception e) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (server == null || !server.running()) {
            final Context ctx = this;
            server = new SlipServer(new SlipServer.Sink() {
                public void print(byte[] data) throws Exception {
                    Printer.send(ctx, data);
                }

                public String printerName() {
                    return Printer.name(ctx);
                }
            });
            new Thread(server::serve, "vyora-print-server").start();
        }
        return START_STICKY;
    }

    private Notification notification() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel("ready", "Vyora Print ready", NotificationManager.IMPORTANCE_MIN));
            b = new Notification.Builder(this, "ready");
        } else b = new Notification.Builder(this);
        String name = Printer.name(this);
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        return b.setSmallIcon(R.drawable.ic_launcher)
                .setContentTitle("Vyora Print is ready")
                .setContentText(name == null ? "Choose the printer" : "Printer: " + name)
                .setContentIntent(open)
                .setOngoing(true)
                .build();
    }

    @Override
    public void onDestroy() {
        if (server != null) server.close();
        Printer.close();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
