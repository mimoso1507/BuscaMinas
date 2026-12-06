package com.mimoso1507.buscaminas.server;

import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Socket;
import java.nio.charset.StandardCharsets;

/** Conexión WebSocket mínima (RFC 6455), solo texto. */
public final class WsConn {
    private static final int MAX_MESSAGE = 1 << 20;

    private final Socket socket;
    private final InputStream in;
    private final OutputStream out;
    private volatile boolean open = true;
    volatile String playerId;

    WsConn(Socket socket, InputStream in, OutputStream out) {
        this.socket = socket;
        this.in = in;
        this.out = out;
    }

    public boolean isOpen() {
        return open;
    }

    public synchronized void send(String text) {
        if (!open) return;
        try {
            writeFrame(0x1, text.getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) {
            close();
        }
    }

    private void writeFrame(int opcode, byte[] p) throws IOException {
        out.write(0x80 | opcode);
        if (p.length < 126) {
            out.write(p.length);
        } else if (p.length < 65536) {
            out.write(126);
            out.write((p.length >> 8) & 0xff);
            out.write(p.length & 0xff);
        } else {
            out.write(127);
            long len = p.length;
            for (int i = 7; i >= 0; i--) out.write((int) ((len >> (8 * i)) & 0xff));
        }
        out.write(p);
        out.flush();
    }

    public void close() {
        open = false;
        try {
            socket.close();
        } catch (IOException ignored) {
        }
    }

    private int readByte() throws IOException {
        int b = in.read();
        if (b < 0) throw new EOFException();
        return b;
    }

    private void readFully(byte[] buf) throws IOException {
        int off = 0;
        while (off < buf.length) {
            int n = in.read(buf, off, buf.length - off);
            if (n < 0) throw new EOFException();
            off += n;
        }
    }

    /** Devuelve el siguiente mensaje de texto, o null si la conexión se cerró. */
    String readMessage() throws IOException {
        ByteArrayOutputStream msg = new ByteArrayOutputStream();
        while (true) {
            int b0 = in.read();
            if (b0 < 0) return null;
            int b1 = readByte();
            boolean fin = (b0 & 0x80) != 0;
            int op = b0 & 0x0f;
            boolean masked = (b1 & 0x80) != 0;
            long len = b1 & 0x7f;
            if (len == 126) {
                len = (readByte() << 8) | readByte();
            } else if (len == 127) {
                len = 0;
                for (int i = 0; i < 8; i++) len = (len << 8) | readByte();
            }
            if (len > MAX_MESSAGE || msg.size() + len > MAX_MESSAGE) throw new IOException("frame too big");
            byte[] mask = new byte[4];
            if (masked) readFully(mask);
            byte[] payload = new byte[(int) len];
            readFully(payload);
            if (masked) {
                for (int i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
            }
            switch (op) {
                case 0x8: // close
                    synchronized (this) {
                        try {
                            writeFrame(0x8, new byte[0]);
                        } catch (IOException ignored) {
                        }
                    }
                    return null;
                case 0x9: // ping
                    synchronized (this) {
                        writeFrame(0xA, payload);
                    }
                    continue;
                case 0xA: // pong
                    continue;
                default:
                    msg.write(payload);
                    if (fin) return new String(msg.toByteArray(), StandardCharsets.UTF_8);
            }
        }
    }
}
