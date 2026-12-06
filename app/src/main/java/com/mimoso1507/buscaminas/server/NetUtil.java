package com.mimoso1507.buscaminas.server;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/** Utilidades para encontrar la IP de la red local (Wi-Fi o punto de acceso). */
public final class NetUtil {
    private NetUtil() {
    }

    public static final class LocalAddr {
        public final NetworkInterface iface;
        public final Inet4Address addr;
        public final int prefix;
        public final int score;

        LocalAddr(NetworkInterface iface, Inet4Address addr, int prefix, int score) {
            this.iface = iface;
            this.addr = addr;
            this.prefix = prefix;
            this.score = score;
        }
    }

    private static int score(String name) {
        String n = name.toLowerCase(Locale.US);
        if (n.startsWith("wlan") || n.startsWith("swlan") || n.startsWith("ap") || n.startsWith("wifi")) return 0;
        if (n.startsWith("eth") || n.startsWith("en") || n.startsWith("rndis") || n.startsWith("usb")) return 1;
        if (n.startsWith("rmnet") || n.startsWith("ccmni") || n.startsWith("v4-") || n.startsWith("tun")
                || n.startsWith("dummy") || n.startsWith("clat") || n.startsWith("docker") || n.startsWith("veth")) return 9;
        return 2;
    }

    /** Direcciones IPv4 privadas de las interfaces activas, ordenadas (Wi-Fi primero). */
    public static List<LocalAddr> localAddresses() {
        List<LocalAddr> out = new ArrayList<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                try {
                    if (!ni.isUp() || ni.isLoopback()) continue;
                } catch (Exception e) {
                    continue;
                }
                int sc = score(ni.getName());
                if (sc >= 9) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress a = ia.getAddress();
                    if (a instanceof Inet4Address && !a.isLoopbackAddress() && a.isSiteLocalAddress()) {
                        out.add(new LocalAddr(ni, (Inet4Address) a, ia.getNetworkPrefixLength(), sc));
                    }
                }
            }
        } catch (Exception ignored) {
        }
        Collections.sort(out, (x, y) -> Integer.compare(x.score, y.score));
        return out;
    }

    public static List<String> localIps() {
        List<String> ips = new ArrayList<>();
        for (LocalAddr a : localAddresses()) {
            String ip = a.addr.getHostAddress();
            if (!ips.contains(ip)) ips.add(ip);
        }
        return ips;
    }

    static boolean sameSubnet(Inet4Address a, InetAddress b, int prefix) {
        if (!(b instanceof Inet4Address) || prefix <= 0 || prefix > 32) return false;
        byte[] x = a.getAddress(), y = b.getAddress();
        int ix = ((x[0] & 0xff) << 24) | ((x[1] & 0xff) << 16) | ((x[2] & 0xff) << 8) | (x[3] & 0xff);
        int iy = ((y[0] & 0xff) << 24) | ((y[1] & 0xff) << 16) | ((y[2] & 0xff) << 8) | (y[3] & 0xff);
        int mask = prefix == 32 ? -1 : ~((1 << (32 - prefix)) - 1);
        return (ix & mask) == (iy & mask);
    }
}
