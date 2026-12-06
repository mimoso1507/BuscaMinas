package com.mimoso1507.buscaminas.server;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Servidor HTTP + WebSocket embebido. Sirve la página del juego (carpeta assets/web)
 * y mantiene la sala multijugador en {@link GameRoom}.
 */
public final class GameServer {

    /** Fuente de los archivos estáticos (en Android: AssetManager). */
    public interface AssetSource {
        InputStream open(String path) throws IOException;
    }

    public static final int DEFAULT_PORT = 8080;
    private static final String WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

    private final AssetSource assets;
    private final String hostToken;
    private final GameRoom room;
    private ServerSocket serverSocket;
    private volatile boolean running;

    public GameServer(AssetSource assets) {
        this.assets = assets;
        byte[] b = new byte[12];
        new SecureRandom().nextBytes(b);
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format(Locale.US, "%02x", x));
        this.hostToken = sb.toString();
        this.room = new GameRoom(hostToken);
    }

    public String getHostToken() {
        return hostToken;
    }

    public synchronized int getPort() {
        return serverSocket == null ? -1 : serverSocket.getLocalPort();
    }

    public boolean isRunning() {
        return running;
    }

    /** Inicia el servidor buscando un puerto libre a partir de preferredPort. */
    public synchronized int start(int preferredPort) throws IOException {
        return start(preferredPort, false);
    }

    /**
     * Inicia el servidor. Con exact=true solo usa ese puerto (lanza IOException si está ocupado);
     * si no, prueba los siguientes puertos libres.
     */
    public synchronized int start(int preferredPort, boolean exact) throws IOException {
        if (running) return serverSocket.getLocalPort();
        ServerSocket ss = null;
        int tries = exact ? 1 : 30;
        for (int p = preferredPort; p < preferredPort + tries && p <= 65535 && ss == null; p++) {
            ServerSocket candidate = new ServerSocket();
            try {
                candidate.setReuseAddress(true);
                candidate.bind(new InetSocketAddress(p));
                ss = candidate;
            } catch (IOException e) {
                try {
                    candidate.close();
                } catch (IOException ignored) {
                }
            }
        }
        if (ss == null) {
            if (exact) throw new IOException("El puerto " + preferredPort + " está ocupado");
            ss = new ServerSocket(0);
        }
        serverSocket = ss;
        running = true;
        final ServerSocket acceptOn = ss;
        Thread t = new Thread(() -> acceptLoop(acceptOn), "bm-accept");
        t.setDaemon(true);
        t.start();
        room.startTicker();
        return ss.getLocalPort();
    }

    public synchronized void stop() {
        running = false;
        room.shutdown();
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (IOException ignored) {
            }
            serverSocket = null;
        }
    }

    private void acceptLoop(ServerSocket ss) {
        while (running) {
            try {
                final Socket s = ss.accept();
                Thread t = new Thread(() -> handle(s), "bm-conn");
                t.setDaemon(true);
                t.start();
            } catch (IOException e) {
                if (!running) return;
            }
        }
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) >= 0) {
            if (c == '\n') break;
            if (c != '\r') buf.write(c);
            if (buf.size() > 8192) throw new IOException("line too long");
        }
        if (c < 0 && buf.size() == 0) return null;
        return new String(buf.toByteArray(), StandardCharsets.ISO_8859_1);
    }

    private void handle(Socket s) {
        try {
            s.setTcpNoDelay(true);
            s.setSoTimeout(45000);
            InputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = new BufferedOutputStream(s.getOutputStream());
            String requestLine = readLine(in);
            if (requestLine == null) return;
            Map<String, String> headers = new HashMap<>();
            String line;
            int count = 0;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                int idx = line.indexOf(':');
                if (idx > 0) {
                    headers.put(line.substring(0, idx).trim().toLowerCase(Locale.US), line.substring(idx + 1).trim());
                }
                if (++count > 100) return;
            }
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0];
            String path = parts[1];
            int q = path.indexOf('?');
            if (q >= 0) path = path.substring(0, q);

            String upgrade = headers.get("upgrade");
            if ("/ws".equals(path) && upgrade != null && upgrade.equalsIgnoreCase("websocket")) {
                String key = headers.get("sec-websocket-key");
                if (key == null) return;
                MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
                String accept = Base64.getEncoder().encodeToString(
                        sha1.digest((key + WS_GUID).getBytes(StandardCharsets.ISO_8859_1)));
                String resp = "HTTP/1.1 101 Switching Protocols\r\n"
                        + "Upgrade: websocket\r\nConnection: Upgrade\r\n"
                        + "Sec-WebSocket-Accept: " + accept + "\r\n\r\n";
                out.write(resp.getBytes(StandardCharsets.ISO_8859_1));
                out.flush();
                WsConn conn = new WsConn(s, in, out);
                try {
                    String msg;
                    while ((msg = conn.readMessage()) != null) {
                        room.onMessage(conn, msg);
                    }
                } catch (IOException ignored) {
                } finally {
                    conn.close();
                    room.onClose(conn);
                }
                return;
            }
            serveStatic(method, path, out);
        } catch (Exception ignored) {
        } finally {
            try {
                s.close();
            } catch (IOException ignored) {
            }
        }
    }

    private static String contentType(String path) {
        String p = path.toLowerCase(Locale.US);
        if (p.endsWith(".html")) return "text/html; charset=utf-8";
        if (p.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".json")) return "application/json; charset=utf-8";
        if (p.endsWith(".webmanifest")) return "application/manifest+json";
        return "application/octet-stream";
    }

    private void serveStatic(String method, String path, OutputStream out) throws IOException {
        if (path.equals("/") || path.isEmpty()) path = "/index.html";
        String rel = path.substring(1);
        byte[] body = null;
        if (!rel.contains("..") && !rel.contains("\\") && rel.matches("[A-Za-z0-9_./-]+")) {
            try (InputStream is = assets.open("web/" + rel)) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] tmp = new byte[8192];
                int n;
                while ((n = is.read(tmp)) > 0) buf.write(tmp, 0, n);
                body = buf.toByteArray();
            } catch (IOException e) {
                body = null;
            }
        }
        String head;
        if (body == null) {
            body = "404".getBytes(StandardCharsets.UTF_8);
            head = "HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\n";
        } else {
            head = "HTTP/1.1 200 OK\r\nContent-Type: " + contentType(rel) + "\r\n";
        }
        head += "Content-Length: " + body.length + "\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.ISO_8859_1));
        if (!"HEAD".equals(method)) out.write(body);
        out.flush();
    }
}
