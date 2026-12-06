package com.mimoso1507.buscaminas.server;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;

/**
 * Estado de la sala multijugador. Todos los métodos públicos están sincronizados.
 *
 * Fases: lobby → playing ⇄ paused → finished → lobby.
 * Modos: "cuenta" (cuenta regresiva tras el primer ganador), "libre" (hasta que todos terminen),
 * "estresado" (termina cuando gana el primero).
 */
final class GameRoom {

    static final String LOBBY = "lobby", PLAYING = "playing", PAUSED = "paused", FINISHED = "finished";

    static final class Player {
        final String id;
        String name;
        boolean host;
        WsConn conn;
        boolean participant;
        String status = "idle"; // idle, playing, won, lost, surrendered, timeout, spectator
        int revealed;
        long time = -1; // ms de juego al terminar
        long joinOrder;
        Player(String id) {
            this.id = id;
        }
        boolean connected() {
            return conn != null && conn.isOpen();
        }
    }

    private final String hostToken;
    private final Random random = new SecureRandom();
    private final Map<String, Player> players = new LinkedHashMap<>();
    private long joinCounter;

    private String phase = LOBBY;
    // Configuración
    private int rows = 16, cols = 16, mines = 40;
    private String mode = "cuenta";
    private int countdown = 60; // segundos
    private boolean hostPlays = true;

    // Partida
    private String gameId = "";
    private int[] mineCells = new int[0];
    private int openCell = -1;
    private long startNanos, pausedAccum, pausedAt;
    private long firstWinAt = -1;
    private JSONObject lastResults;
    private String notice = "";

    private boolean dirty;
    private long lastBroadcast;
    private Thread ticker;
    private volatile boolean alive = true;

    GameRoom(String hostToken) {
        this.hostToken = hostToken;
    }

    // ---------------------------------------------------------------- tiempo

    private long gameTime() {
        if (startNanos == 0) return 0;
        long now = System.nanoTime();
        long paused = pausedAccum + (PAUSED.equals(phase) ? now - pausedAt : 0);
        return Math.max(0, (now - startNanos - paused) / 1_000_000L);
    }

    void startTicker() {
        if (ticker != null) return;
        ticker = new Thread(() -> {
            while (alive) {
                try {
                    Thread.sleep(200);
                } catch (InterruptedException e) {
                    return;
                }
                tick();
            }
        }, "bm-ticker");
        ticker.setDaemon(true);
        ticker.start();
    }

    synchronized void shutdown() {
        alive = false;
        for (Player p : players.values()) {
            if (p.conn != null) p.conn.close();
        }
        players.clear();
    }

    private synchronized void tick() {
        if (PLAYING.equals(phase)) checkEnd();
        long now = System.currentTimeMillis();
        boolean active = PLAYING.equals(phase) || PAUSED.equals(phase);
        if (dirty || (active && now - lastBroadcast >= 1000) || now - lastBroadcast >= 5000) {
            broadcastState();
        }
    }

    // ---------------------------------------------------------------- mensajes

    synchronized void onClose(WsConn conn) {
        Player p = conn.playerId == null ? null : players.get(conn.playerId);
        if (p != null && p.conn == conn) {
            p.conn = null;
            if (LOBBY.equals(phase) || FINISHED.equals(phase)) {
                // En la sala de espera quitamos a los desconectados (salvo el anfitrión).
                if (!p.host) players.remove(p.id);
            }
            dirty = true;
        }
    }

    synchronized void onMessage(WsConn conn, String text) {
        try {
            JSONObject m = new JSONObject(text);
            String t = m.optString("t");
            if ("hello".equals(t)) {
                hello(conn, m);
                return;
            }
            Player p = conn.playerId == null ? null : players.get(conn.playerId);
            if (p == null || p.conn != conn) return;
            switch (t) {
                case "ping":
                    break;
                case "name":
                    p.name = cleanName(m.optString("name"), p);
                    dirty = true;
                    break;
                case "progress":
                    if (isCurrent(m) && PLAYING.equals(phase) && "playing".equals(p.status)) {
                        p.revealed = Math.max(0, Math.min(m.optInt("revealed"), safeTotal()));
                        dirty = true;
                    }
                    break;
                case "win":
                    if (isCurrent(m) && PLAYING.equals(phase) && "playing".equals(p.status)) {
                        p.status = "won";
                        p.time = gameTime();
                        p.revealed = safeTotal();
                        if (firstWinAt < 0) firstWinAt = p.time;
                        dirty = true;
                        checkEnd();
                    }
                    break;
                case "lose":
                case "surrender":
                    if (isCurrent(m) && (PLAYING.equals(phase) || PAUSED.equals(phase)) && "playing".equals(p.status)) {
                        p.status = "lose".equals(t) ? "lost" : "surrendered";
                        p.time = gameTime();
                        if (m.has("revealed")) p.revealed = Math.max(0, Math.min(m.optInt("revealed"), safeTotal()));
                        dirty = true;
                        if (PLAYING.equals(phase)) checkEnd();
                    }
                    break;
                default:
                    if (p.host) hostAction(t, m, conn);
            }
        } catch (Exception e) {
            // mensaje inválido: se ignora
        }
    }

    private boolean isCurrent(JSONObject m) {
        return gameId.equals(m.optString("gameId"));
    }

    private String cleanName(String raw, Player p) {
        String n = raw == null ? "" : raw.replaceAll("[\\p{Cntrl}<>]", "").trim();
        if (n.length() > 20) n = n.substring(0, 20);
        if (n.isEmpty()) n = p.host ? "Anfitrión" : "Jugador " + p.joinOrder;
        return n;
    }

    private void hello(WsConn conn, JSONObject m) throws JSONException {
        String id = m.optString("id");
        if (id.isEmpty() || id.length() > 64) {
            sendError(conn, "Identificador inválido");
            return;
        }
        boolean isHost = hostToken.equals(m.optString("token"));
        Player p = players.get(id);
        if (p == null) {
            p = new Player(id);
            p.joinOrder = ++joinCounter;
            boolean inGame = PLAYING.equals(phase) || PAUSED.equals(phase);
            p.status = inGame ? "spectator" : "idle";
            players.put(id, p);
        } else if (p.conn != null && p.conn != conn) {
            WsConn old = p.conn;
            p.conn = null;
            old.playerId = null;
            old.close();
        }
        p.host = isHost;
        p.conn = conn;
        conn.playerId = id;
        p.name = cleanName(m.optString("name"), p);

        JSONObject welcome = new JSONObject();
        welcome.put("t", "welcome");
        welcome.put("id", id);
        welcome.put("host", isHost);
        conn.send(welcome.toString());

        if ((PLAYING.equals(phase) || PAUSED.equals(phase)) && p.participant) {
            conn.send(startMessage().toString());
        }
        if (FINISHED.equals(phase) && lastResults != null) {
            conn.send(lastResults.toString());
        }
        dirty = true;
        broadcastState();
    }

    private void hostAction(String t, JSONObject m, WsConn conn) throws JSONException {
        switch (t) {
            case "config":
                if (LOBBY.equals(phase) || FINISHED.equals(phase)) {
                    applyConfig(m);
                    dirty = true;
                }
                break;
            case "start":
                if (LOBBY.equals(phase) || FINISHED.equals(phase)) {
                    applyConfig(m);
                    startGame(conn);
                }
                break;
            case "pause":
                if (PLAYING.equals(phase)) {
                    phase = PAUSED;
                    pausedAt = System.nanoTime();
                    dirty = true;
                }
                break;
            case "resume":
                if (PAUSED.equals(phase)) {
                    pausedAccum += System.nanoTime() - pausedAt;
                    phase = PLAYING;
                    dirty = true;
                }
                break;
            case "abandon":
                if (PLAYING.equals(phase) || PAUSED.equals(phase)) {
                    toLobby("El anfitrión abandonó la partida.");
                    JSONObject ab = new JSONObject();
                    ab.put("t", "abandoned");
                    broadcast(ab.toString());
                }
                break;
            case "lobby":
                if (FINISHED.equals(phase)) toLobby("");
                break;
            case "kick": {
                Player k = players.get(m.optString("id"));
                if (k != null && !k.host) {
                    players.remove(k.id);
                    if (k.conn != null) {
                        JSONObject kicked = new JSONObject();
                        kicked.put("t", "kicked");
                        k.conn.send(kicked.toString());
                        k.conn.playerId = null;
                        k.conn.close();
                    }
                    dirty = true;
                }
                break;
            }
            default:
                break;
        }
    }

    private void applyConfig(JSONObject m) {
        if (m.has("rows")) rows = clamp(m.optInt("rows", rows), 5, 60);
        if (m.has("cols")) cols = clamp(m.optInt("cols", cols), 5, 60);
        if (m.has("mines")) mines = m.optInt("mines", mines);
        mines = clamp(mines, 1, rows * cols - 9);
        String md = m.optString("mode", mode);
        if (md.equals("cuenta") || md.equals("libre") || md.equals("estresado")) mode = md;
        if (m.has("countdown")) countdown = clamp(m.optInt("countdown", countdown), 0, 99 * 60 + 59);
        if (m.has("hostPlays")) hostPlays = m.optBoolean("hostPlays", hostPlays);
    }

    private static int clamp(int v, int lo, int hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    private int safeTotal() {
        return rows * cols - mineCells.length;
    }

    private void toLobby(String msg) {
        phase = LOBBY;
        notice = msg;
        startNanos = 0;
        firstWinAt = -1;
        List<String> gone = new ArrayList<>();
        for (Player p : players.values()) {
            if (!p.connected() && !p.host) {
                gone.add(p.id);
                continue;
            }
            p.participant = false;
            p.status = "idle";
            p.revealed = 0;
            p.time = -1;
        }
        for (String id : gone) players.remove(id);
        dirty = true;
    }

    private void startGame(WsConn hostConn) throws JSONException {
        List<Player> parts = new ArrayList<>();
        for (Player p : players.values()) {
            if (!p.connected()) continue;
            if (p.host && !hostPlays) continue;
            parts.add(p);
        }
        if (parts.isEmpty()) {
            sendError(hostConn, "No hay jugadores conectados para iniciar.");
            return;
        }
        // Generar tablero (idéntico para todos)
        int total = rows * cols;
        List<Integer> cells = new ArrayList<>(total);
        for (int i = 0; i < total; i++) cells.add(i);
        Collections.shuffle(cells, random);
        mineCells = new int[mines];
        boolean[] isMine = new boolean[total];
        for (int i = 0; i < mines; i++) {
            mineCells[i] = cells.get(i);
            isMine[mineCells[i]] = true;
        }
        // Celda inicial segura: preferimos una con 0 minas alrededor (se abre igual para todos)
        int best = -1, bestCount = 99;
        List<Integer> zeros = new ArrayList<>();
        for (int i = 0; i < total; i++) {
            if (isMine[i]) continue;
            int c = adjacentMines(isMine, i);
            if (c == 0) zeros.add(i);
            if (c < bestCount) {
                bestCount = c;
                best = i;
            }
        }
        openCell = zeros.isEmpty() ? best : zeros.get(random.nextInt(zeros.size()));

        gameId = Long.toString(System.currentTimeMillis(), 36) + Integer.toString(random.nextInt(1296), 36);
        for (Player p : players.values()) {
            p.participant = parts.contains(p);
            p.status = p.participant ? "playing" : "spectator";
            p.revealed = 0;
            p.time = -1;
        }
        phase = PLAYING;
        notice = "";
        lastResults = null;
        firstWinAt = -1;
        pausedAccum = 0;
        startNanos = System.nanoTime();
        String start = startMessage().toString();
        for (Player p : parts) p.conn.send(start);
        dirty = true;
        broadcastState();
    }

    private int adjacentMines(boolean[] isMine, int idx) {
        int r = idx / cols, c = idx % cols, n = 0;
        for (int dr = -1; dr <= 1; dr++) {
            for (int dc = -1; dc <= 1; dc++) {
                if (dr == 0 && dc == 0) continue;
                int rr = r + dr, cc = c + dc;
                if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
                if (isMine[rr * cols + cc]) n++;
            }
        }
        return n;
    }

    private JSONObject startMessage() throws JSONException {
        JSONObject s = new JSONObject();
        s.put("t", "start");
        s.put("gameId", gameId);
        s.put("rows", rows);
        s.put("cols", cols);
        JSONArray arr = new JSONArray();
        for (int c : mineCells) arr.put(c);
        s.put("mines", arr);
        s.put("open", openCell);
        s.put("mode", mode);
        s.put("countdown", countdown);
        return s;
    }

    private void checkEnd() {
        int playingConnected = 0, finished = 0;
        for (Player p : players.values()) {
            if (!p.participant) continue;
            if ("playing".equals(p.status)) {
                if (p.connected()) playingConnected++;
            } else {
                finished++;
            }
        }
        boolean end = false;
        if (playingConnected == 0 && finished > 0) end = true;
        if (firstWinAt >= 0) {
            if ("estresado".equals(mode)) end = true;
            if ("cuenta".equals(mode) && gameTime() >= firstWinAt + countdown * 1000L) end = true;
        }
        if (end) finishGame();
    }

    private void finishGame() {
        try {
            phase = FINISHED;
            long now = gameTime();
            List<Player> parts = new ArrayList<>();
            for (Player p : players.values()) {
                if (!p.participant) continue;
                if ("playing".equals(p.status)) {
                    p.status = "timeout";
                    p.time = now;
                }
                parts.add(p);
            }
            Collections.sort(parts, (a, b) -> {
                boolean aw = "won".equals(a.status), bw = "won".equals(b.status);
                if (aw != bw) return aw ? -1 : 1;
                if (aw) return Long.compare(a.time, b.time);
                if (a.revealed != b.revealed) return b.revealed - a.revealed;
                return Long.compare(b.time, a.time); // aguantó más tiempo
            });
            JSONArray ranking = new JSONArray();
            int pos = 0;
            for (Player p : parts) {
                JSONObject o = new JSONObject();
                o.put("pos", ++pos);
                o.put("id", p.id);
                o.put("name", p.name);
                o.put("status", p.status);
                o.put("time", p.time);
                o.put("progress", safeTotal() == 0 ? 0 : (double) p.revealed / safeTotal());
                ranking.put(o);
            }
            JSONObject r = new JSONObject();
            r.put("t", "results");
            r.put("gameId", gameId);
            r.put("date", System.currentTimeMillis());
            r.put("config", configJson());
            r.put("ranking", ranking);
            lastResults = r;
            broadcast(r.toString());
            dirty = true;
        } catch (JSONException ignored) {
        }
    }

    private JSONObject configJson() throws JSONException {
        JSONObject c = new JSONObject();
        c.put("rows", rows);
        c.put("cols", cols);
        c.put("mines", mines);
        c.put("mode", mode);
        c.put("countdown", countdown);
        c.put("hostPlays", hostPlays);
        return c;
    }

    private void sendError(WsConn conn, String msg) throws JSONException {
        JSONObject e = new JSONObject();
        e.put("t", "error");
        e.put("msg", msg);
        conn.send(e.toString());
    }

    private void broadcast(String text) {
        for (Player p : players.values()) {
            if (p.conn != null) p.conn.send(text);
        }
    }

    private void broadcastState() {
        dirty = false;
        lastBroadcast = System.currentTimeMillis();
        try {
            JSONObject s = new JSONObject();
            s.put("t", "state");
            s.put("phase", phase);
            s.put("gameId", gameId);
            s.put("config", configJson());
            s.put("notice", notice);
            long gt = gameTime();
            s.put("elapsed", gt);
            if (firstWinAt >= 0 && "cuenta".equals(mode) && startNanos != 0) {
                s.put("countdownLeft", Math.max(0, firstWinAt + countdown * 1000L - gt));
            }
            s.put("safeTotal", rows * cols - (startNanos != 0 ? mineCells.length : mines));
            JSONArray arr = new JSONArray();
            for (Player p : players.values()) {
                JSONObject o = new JSONObject();
                o.put("id", p.id);
                o.put("name", p.name);
                o.put("host", p.host);
                o.put("connected", p.connected());
                o.put("participant", p.participant);
                o.put("status", p.status);
                o.put("revealed", p.revealed);
                o.put("time", p.time);
                arr.put(o);
            }
            s.put("players", arr);
            broadcast(s.toString());
        } catch (JSONException ignored) {
        }
    }
}
