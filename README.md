# 💣 BuscaMinas

Buscaminas para Android con modo de **un jugador** y **multijugador en la red Wi-Fi**: solo el anfitrión necesita la app, los demás juegan desde el navegador.

## Descargar e instalar

1. Ve a **[Releases](../../releases/latest)** y descarga `BuscaMinas-v1.0.N.apk` en el teléfono.
2. Ábrelo e instálalo (Android pedirá permitir "instalar apps desconocidas" la primera vez).
3. Para **actualizar**, descarga la versión nueva e instálala encima: se conservan los puntajes.

> Cada cambio en la rama `main` compila un APK nuevo automáticamente (GitHub Actions) con un número de versión mayor.
> En otras ramas el APK queda en la pestaña *Actions* → la ejecución → *Artifacts*.

## Cómo se juega

- **Tocar** una casilla: descubrirla. Tocar un número con sus banderas completas descubre los vecinos.
- **Mantener presionado**: poner/quitar bandera. El botón ⛏/🚩 invierte esto (modo bandera).
- **− / +**: zoom del tablero.

### Un jugador
Elige filas × columnas y minas (o Fácil / Medio / Difícil). Se guardan récords por tamaño.

### Multijugador
1. El anfitrión abre **Multijugador (anfitrión)**. La app muestra `IP:PUERTO` (y `buscaminas.local:PUERTO`).
   El anfitrión puede escribir otro **puerto** (1024–65535) y la app recuerda el último que eligió.
2. Los demás, en la **misma red Wi-Fi**, abren esa dirección en el navegador (`http://IP:PUERTO`), escriben su nombre y se unen.
   - `buscaminas.local` funciona en iPhone, Mac, Windows y Linux; en Android usa la IP.
   - También sirve si el anfitrión comparte datos como *punto de acceso* y los demás se conectan a él.
3. El anfitrión elige filas × columnas, minas, modo y si él también juega, y pulsa **Iniciar**.
   **Todos reciben exactamente el mismo tablero** (mismas minas) y la misma casilla inicial ya abierta.
4. El anfitrión puede **pausar** (se oculta el tablero a todos), **seguir** o **abandonar** la partida.
5. Cada jugador tiene el botón **Rendirse**. Si pisas una mina, quedas fuera de la partida.

**Modos**

| Modo | Cuándo termina |
|---|---|
| Cuenta regresiva | Cuando gana el primero empieza la cuenta (`mm:ss` que define el anfitrión). Al llegar a 0 termina. |
| Libre | Sin límite: termina cuando todos han terminado (ganado, explotado o rendido). Escribir `libre` en el tiempo también lo activa. |
| Estresado | Termina en cuanto **un** jugador gana. |

**Ranking**: primero los que ganaron, ordenados por menor tiempo; después el resto por porcentaje del tablero descubierto.
Los resultados se guardan en el teléfono del anfitrión y en el navegador de cada jugador (pestaña *Puntajes*).

En el navegador, **📲 Instalar** crea un acceso directo en la pantalla de inicio (en Android: menú ⋮ → *Agregar a la pantalla principal*; en iPhone: Compartir → *Agregar a inicio*). Con un puerto fijo el acceso directo sigue sirviendo mientras la IP del anfitrión no cambie.

**🔊 Sonidos**: descubrir, cascada, bandera, explosión, victoria, inicio, pausa, cuenta regresiva (últimos 10 s) y aviso cuando otro jugador termina. Se pueden silenciar con 🔊/🔇.

**🎨 Temas**: 16 temas de colores con textura de fondo (Clásico, Gris retro, Bosque, Océano, Atardecer, Neón, Dulce, Madera, Desierto, Hielo, Lava, Espacio, Menta, Cuaderno, Terminal, Uva). Cada dispositivo guarda el suyo.

En el navegador, **⛶ Maximizar** pone pantalla completa y oculta todo lo que no es el juego (⤡ para salir).

## Notas técnicas

- App Android nativa (Java, sin dependencias) con un `WebView`; la misma página web (`app/src/main/assets/web`) la usan la app y los navegadores.
- El anfitrión ejecuta un servidor HTTP + WebSocket propio (puerto 8080 o el siguiente libre) y responde mDNS para `buscaminas.local`.
- Para que el teléfono anfitrión no se duerma, la pantalla se mantiene encendida mientras la sala está abierta. Si cierras la app, la sala se cierra.

### Actualizaciones sin errores
Android solo permite instalar encima si **el `applicationId` y la firma son los mismos** y el `versionCode` es mayor:
- `applicationId` fijo: `com.mimoso1507.buscaminas` (no cambiarlo).
- Llave de firma fija en `app/buscaminas-release.jks` (no borrarla ni regenerarla; si se pierde, habrá que desinstalar para instalar versiones nuevas).
- `versionCode = 100 + número de compilación de GitHub Actions`, siempre creciente.

Compilar localmente: `./gradlew assembleRelease` (requiere Android SDK).
