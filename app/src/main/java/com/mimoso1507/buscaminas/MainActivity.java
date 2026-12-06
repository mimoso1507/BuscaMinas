package com.mimoso1507.buscaminas;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import com.mimoso1507.buscaminas.server.GameServer;
import com.mimoso1507.buscaminas.server.MdnsResponder;
import com.mimoso1507.buscaminas.server.NetUtil;

import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends Activity {

    // El servidor vive mientras viva el proceso (sobrevive a recreaciones de la actividad).
    private static GameServer server;
    private static MdnsResponder mdns;
    private static WifiManager.MulticastLock multicastLock;

    private WebView web;
    private SharedPreferences prefs;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("buscaminas", MODE_PRIVATE);
        Window w = getWindow();
        w.setStatusBarColor(Color.parseColor("#1b2333"));
        w.setNavigationBarColor(Color.parseColor("#1b2333"));

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#1b2333"));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);
        web.setWebViewClient(new WebViewClient());
        web.setWebChromeClient(new WebChromeClient());
        web.addJavascriptInterface(new Bridge(), "BM");
        setContentView(web);
        web.loadUrl("file:///android_asset/web/index.html");
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(window.onAndroidBack && window.onAndroidBack()) ? 'y' : 'n'", value -> {
            if (value == null || !value.contains("y")) {
                MainActivity.super.onBackPressed();
            }
        });
    }

    @Override
    protected void onDestroy() {
        if (isFinishing()) stopServerInternal();
        if (web != null) web.destroy();
        super.onDestroy();
    }

    private void applyImmersive(boolean on) {
        Window w = getWindow();
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = w.getInsetsController();
            if (c == null) return;
            if (on) {
                c.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            } else {
                c.show(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
            }
        } else {
            View d = w.getDecorView();
            d.setSystemUiVisibility(on
                    ? View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    : View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        }
    }

    private synchronized void stopServerInternal() {
        if (mdns != null) {
            mdns.stop();
            mdns = null;
        }
        if (multicastLock != null) {
            try {
                multicastLock.release();
            } catch (Exception ignored) {
            }
            multicastLock = null;
        }
        if (server != null) {
            server.stop();
            server = null;
        }
    }

    /** Puente JavaScript ⇄ Android, disponible en la página como window.BM */
    private class Bridge {
        /**
         * Abre la sala en el puerto pedido. exact=false: si está ocupado usa el siguiente libre.
         * exact=true (cambio de puerto): si está ocupado devuelve error y deja la sala como estaba.
         */
        @JavascriptInterface
        public String startServer(int port, boolean exact) {
            JSONObject o = new JSONObject();
            try {
                synchronized (MainActivity.this) {
                    if (port < 1024 || port > 65535) throw new IllegalArgumentException("Puerto inválido (1024-65535)");
                    if (server != null && server.getPort() != port) {
                        // Cambiar de puerto: primero abrir el nuevo; si falla se conserva el actual.
                        GameServer gs = new GameServer(path -> getAssets().open(path));
                        gs.start(port, exact);
                        server.stop();
                        server = gs;
                    }
                    if (server == null) {
                        GameServer gs = new GameServer(path -> getAssets().open(path));
                        gs.start(port, exact);
                        server = gs;
                        try {
                            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                            if (wm != null) {
                                multicastLock = wm.createMulticastLock("buscaminas-mdns");
                                multicastLock.setReferenceCounted(false);
                                multicastLock.acquire();
                            }
                        } catch (Exception ignored) {
                        }
                        MdnsResponder m = new MdnsResponder();
                        mdns = m.start() ? m : null;
                    }
                    o.put("ok", true);
                    o.put("port", server.getPort());
                    o.put("token", server.getHostToken());
                    o.put("mdns", mdns != null ? MdnsResponder.HOSTNAME : "");
                    o.put("ips", new JSONArray(NetUtil.localIps()));
                }
            } catch (Exception e) {
                try {
                    o.put("ok", false);
                    o.put("error", String.valueOf(e.getMessage()));
                } catch (Exception ignored) {
                }
            }
            return o.toString();
        }

        @JavascriptInterface
        public String localIps() {
            return new JSONArray(NetUtil.localIps()).toString();
        }

        @JavascriptInterface
        public void stopServer() {
            stopServerInternal();
        }

        @JavascriptInterface
        public String storeGet(String key) {
            return prefs.getString(key, null);
        }

        @JavascriptInterface
        public void storeSet(String key, String value) {
            if (value == null) prefs.edit().remove(key).apply();
            else prefs.edit().putString(key, value).apply();
        }

        @JavascriptInterface
        public void vibrate(int ms) {
            try {
                Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                if (v == null) return;
                v.vibrate(VibrationEffect.createOneShot(Math.max(1, ms), VibrationEffect.DEFAULT_AMPLITUDE));
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void keepScreenOn(boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        @JavascriptInterface
        public void immersive(boolean on) {
            runOnUiThread(() -> applyImmersive(on));
        }

        @JavascriptInterface
        public String version() {
            try {
                PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
                return pi.versionName;
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void exitApp() {
            runOnUiThread(MainActivity.this::finish);
        }
    }
}
