package com.vyora.print;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * The tiny web server of Vyora Print, only on this phone (127.0.0.1). Plain Java (no Android parts) so it can be
 * tested on a PC. POST /print = ESC/POS bytes to the printer · GET /status · OPTIONS = browser pre-check.
 */
final class SlipServer {
    interface Sink {
        void print(byte[] data) throws Exception;

        String printerName();
    }

    static final int PORT = 18089;
    private static final int MAX_BODY = 1024 * 1024;
    private final Sink sink;
    private volatile ServerSocket server;

    SlipServer(Sink sink) {
        this.sink = sink;
    }

    boolean running() {
        return server != null;
    }

    void close() {
        try {
            if (server != null) server.close();
        } catch (Exception ignored) {
        }
    }

    void serve() {
        try (ServerSocket s = new ServerSocket(PORT, 16, InetAddress.getByName("127.0.0.1"))) {
            server = s;
            while (!s.isClosed()) {
                Socket c = s.accept();
                new Thread(() -> handle(c), "vyora-print-req").start();
            }
        } catch (Exception ignored) {
        } finally {
            server = null;
        }
    }

    /** Only Vyora pages may print: the live site, its previews, and the camp laptop / local network. */
    static boolean allowedOrigin(String origin) {
        if (origin == null) return true; // not a web page (e.g. a test from the phone itself)
        try {
            URI u = new URI(origin);
            String h = u.getHost() == null ? "" : u.getHost().toLowerCase(Locale.ROOT);
            if (h.equals("ohc-operational-system.vercel.app")) return true;
            if (h.startsWith("ohc-operational-system") && h.endsWith(".vercel.app")) return true;
            if (h.equals("localhost") || h.startsWith("127.") || h.startsWith("10.") || h.startsWith("192.168.")) return true;
            if (h.startsWith("172.")) {
                String[] p = h.split("\\.");
                int second = p.length > 1 ? Integer.parseInt(p[1]) : 0;
                return second >= 16 && second <= 31;
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    private static String readLine(InputStream in) throws Exception {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int ch;
        while ((ch = in.read()) != -1) {
            if (ch == '\n') break;
            if (ch != '\r') b.write(ch);
            if (b.size() > 8192) throw new Exception("line too long");
        }
        return b.toString("ISO-8859-1");
    }

    private void handle(Socket c) {
        try (Socket sock = c) {
            sock.setSoTimeout(15000);
            InputStream in = new BufferedInputStream(sock.getInputStream());
            OutputStream out = sock.getOutputStream();
            String[] request = readLine(in).split(" ");
            if (request.length < 2) return;
            String method = request[0].toUpperCase(Locale.ROOT);
            String path = request[1];
            Map<String, String> headers = new HashMap<>();
            for (String line = readLine(in); !line.isEmpty(); line = readLine(in)) {
                int i = line.indexOf(':');
                if (i > 0) headers.put(line.substring(0, i).trim().toLowerCase(Locale.ROOT), line.substring(i + 1).trim());
            }
            String origin = headers.get("origin");
            if (!allowedOrigin(origin)) {
                reply(out, 403, "Forbidden", null, "This site may not print here.");
                return;
            }
            if (method.equals("OPTIONS")) {
                reply(out, 204, "No Content", origin, null);
                return;
            }
            if (method.equals("GET") && path.startsWith("/status")) {
                String name = sink.printerName();
                reply(out, 200, "OK", origin, "{\"ok\":true,\"printer\":" + (name == null ? "null" : "\"" + name.replace("\"", "") + "\"") + "}");
                return;
            }
            if (method.equals("POST") && path.startsWith("/print")) {
                int len = Integer.parseInt(headers.getOrDefault("content-length", "0"));
                if (len <= 0 || len > MAX_BODY) {
                    reply(out, 400, "Bad Request", origin, "No slip received.");
                    return;
                }
                byte[] body = new byte[len];
                int got = 0;
                while (got < len) {
                    int r = in.read(body, got, len - got);
                    if (r < 0) break;
                    got += r;
                }
                if (got < len) return;
                try {
                    sink.print(body);
                    reply(out, 200, "OK", origin, "printed");
                } catch (Exception e) {
                    reply(out, 503, "Service Unavailable", origin, e.getMessage());
                }
                return;
            }
            reply(out, 404, "Not Found", origin, "Not found.");
        } catch (Exception ignored) {
        }
    }

    private static void reply(OutputStream out, int code, String text, String origin, String body) throws Exception {
        byte[] b = body == null ? new byte[0] : body.getBytes(StandardCharsets.UTF_8);
        StringBuilder h = new StringBuilder("HTTP/1.1 " + code + " " + text + "\r\n");
        if (origin != null) {
            h.append("Access-Control-Allow-Origin: ").append(origin).append("\r\n");
            h.append("Vary: Origin\r\n");
            h.append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n");
            h.append("Access-Control-Allow-Headers: Content-Type\r\n");
            h.append("Access-Control-Allow-Private-Network: true\r\n");
            h.append("Access-Control-Max-Age: 600\r\n");
        }
        h.append("Content-Type: text/plain; charset=utf-8\r\n");
        h.append("Content-Length: ").append(b.length).append("\r\n");
        h.append("Connection: close\r\n\r\n");
        out.write(h.toString().getBytes(StandardCharsets.ISO_8859_1));
        out.write(b);
        out.flush();
    }

}
