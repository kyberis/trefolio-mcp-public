# Nodo Lightning de producción (phoenixd en esta máquina)

phoenixd recibe los sats de los agentes. Corre en la máquina del operador (Mac Studio) con Docker, sin puertos abiertos: Cloudflare Tunnel lo publica en `ln.trefolio.com` y Cloudflare Access solo deja pasar a quien tiene el token de servicio (las Lambdas).

> **La semilla es el dinero.** Claude no la ve ni la toca. Si se pierde `seed.dat` sin backup, se pierden los fondos.
>
> Los pasos marcados 🔒 muestran secretos: córrelos **solo en tu app Terminal**, nunca con `!` dentro de Claude Code (lo que imprime `!` queda en la conversación).

## 0. Que la máquina no se duerma

El reposo del sistema está en 1 minuto. Si la máquina se duerme, los pagos se caen.

```bash
sudo pmset -a sleep 0 disksleep 0     # nunca dormir (la pantalla puede apagarse igual)
pmset -g | grep -E " sleep "          # debe decir: sleep 0
```

Docker Desktop: *Settings → General → Start Docker Desktop when you sign in*. Y en *Usuarios y grupos*, inicio de sesión automático, para que vuelva solo después de un corte de luz.

## 1. Primer arranque: phoenixd genera la semilla

```bash
cd ~/trefolio-mcp
docker compose -f host/compose.yml up -d phoenixd
docker compose -f host/compose.yml logs phoenixd | head -40   # "Generating new seed...done", nodeid
```

Se crean en `~/.phoenix/`:
- `seed.dat`: las 12 palabras.
- `phoenix.conf`: `http-password` (acceso total, puede gastar) y `http-password-limited-access` (solo puede crear facturas y leer pagos).
- La base de datos de canales.

## 2. Backup de la semilla (offline) 🔒

```bash
cat ~/.phoenix/seed.dat
```

Escribe las 12 palabras en papel (o en un medio desconectado) y guárdalo en un lugar seguro. No las pegues en chats, mails, notas en la nube ni en Claude. Si alguna vez restauras, usa esa semilla en **una sola** instancia de phoenixd: compartirla entre dos nodos causa cierres forzados de canal.

## 3. Contraseña limitada para las Lambdas 🔒

```bash
grep http-password-limited-access ~/.phoenix/phoenix.conf
```

Ese valor va a SSM como `PHOENIXD_PASSWORD` (lo carga `npm run aws:secrets`, paso 4 de `docs/deploy-aws.md`). **Nunca uses `http-password`** (acceso total) fuera de esta máquina.

## 4. Cloudflare Tunnel

En el dashboard de Cloudflare → *Zero Trust → Networks → Tunnels → Create a tunnel* (tipo Cloudflared), nombre `trefolio-ln`:

1. Copia el token del conector y crea `host/.env` a partir de `host/.env.example` con `CLOUDFLARE_TUNNEL_TOKEN=...`.
2. *Public hostname*: `ln.trefolio.com` → servicio `HTTP` → `phoenixd:9740`.

```bash
docker compose -f host/compose.yml --profile tunnel up -d
docker compose -f host/compose.yml --profile tunnel logs cloudflared | tail -5   # "Registered tunnel connection"
```

`ln.trefolio.com` es el **único** registro proxeado (nube naranja). `mcp` y `backend` van en DNS only.

## 5. Cloudflare Access (obligatorio)

Las Lambdas no tienen IP fija, así que el túnel se protege con un token de servicio.

1. *Zero Trust → Access → Service Auth → Service Tokens → Create*: nombre `trefolio-lambda`, duración sin vencimiento (o 1 año con recordatorio). Guarda el **Client ID** y el **Client Secret**: van a SSM como `CF_ACCESS_CLIENT_ID` y `CF_ACCESS_CLIENT_SECRET`.
2. *Access → Applications → Add → Self-hosted*: dominio `ln.trefolio.com`. Política: acción **Service Auth**, regla *Include → Service Token → trefolio-lambda*. Sin otras políticas.
3. *Security → Bots*: si Bot Fight Mode está activo, crea una excepción para `ln.trefolio.com`, o puede desafiar a las IPs de AWS.

## 6. Probar desde esta máquina 🔒

```bash
LIMITED=$(grep http-password-limited-access ~/.phoenix/phoenix.conf | cut -d= -f2)
curl -s -u ":$LIMITED" -H "CF-Access-Client-Id: <id>" -H "CF-Access-Client-Secret: <secret>" https://ln.trefolio.com/getinfo
# sin los headers de Access debe responder 403 de Cloudflare:
curl -s -o /dev/null -w "%{http_code}\n" https://ln.trefolio.com/getinfo
```

La prueba definitiva es desde la Lambda desplegada: `buy_credits` en prod debe devolver una factura (paso 9 de `docs/deploy-aws.md`).

## 7. Liquidez: el primer pago abre el canal

phoenixd compra liquidez entrante automáticamente (por defecto 2.000.000 sats de capacidad). Hasta que exista el primer canal:
- Un pago suficientemente grande para cubrir la comisión de servicio (~1 % de la liquidez pedida) más la de minería abre el canal enseguida.
- Un pago **demasiado chico** (como los 300–500 sats de un agente) se suma al **fee credit, que no es reembolsable**, y el agente no ve un error.

El cobro viene **activado** por defecto. Por eso, **antes de cargar los CNAME de `mcp`/`backend`** (paso 6 de `docs/deploy-aws.md`), crea una factura grande y págala desde tu propia wallet para abrir el canal. Calcula el monto con https://phoenix.acinq.co/server/auto-liquidity (suele ser de decenas de miles de sats).

```bash
docker compose -f host/compose.yml exec phoenixd ./phoenix-cli createinvoice --amountSat=<monto> --description="abrir canal"
docker compose -f host/compose.yml exec phoenixd ./phoenix-cli listchannels   # debe aparecer el canal
```

## 8. Retiros a una wallet fría

Mantén poco saldo en el nodo. Periódicamente (desde esta máquina; `phoenix-cli` usa el acceso total de `phoenix.conf`):

```bash
docker compose -f host/compose.yml exec phoenixd ./phoenix-cli getbalance
docker compose -f host/compose.yml exec phoenixd ./phoenix-cli sendtoaddress --address=<bc1...> --amountSat=<monto> --feerateSatByte=<n>
```

## Si la máquina se apaga

Los agentes reciben `payments_unavailable` (no se cobra nada) y el resto del MCP sigue respondiendo. Al volver, `restart: unless-stopped` levanta phoenixd y el túnel solos cuando arranca Docker Desktop.
