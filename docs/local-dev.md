# Desarrollo local con Docker (simula producción)

El stack local corre **los mismos bundles de Lambda** que producción (`dist/*/index.mjs`) detrás de un adaptador que imita una Function URL (`tools/local-lambda.mjs`), con:

| Servicio | Simula en prod |
| --- | --- |
| `caddy` → `https://mcp.trefolio.localhost`, `https://backend.trefolio.localhost` | CloudFront + ACM (agrega la IP del cliente al final de `X-Forwarded-For`) |
| `orchestrator`, `backend` | Lambdas con Function URL |
| `dynamodb` (DynamoDB Local, `127.0.0.1:8000`) | DynamoDB aprovisionada (tabla única) |
| `bitcoind` + `lnd-server` (regtest) | phoenixd en la máquina de casa (misma interfaz `LightningNode`) |
| `lnd-agent` | la wallet de un agente que paga |
| `docker/.env.local.example` (+ `.env.local` opcional) | SSM Parameter Store |

## Levantar

```bash
npm install
npm run docker:up      # build + docker compose up + mina, fondea y abre el canal agent→server
npm run e2e            # 19 chequeos: discovery, L402 por MCP y REST con pagos reales, créditos, backend
```

- Backend: https://backend.trefolio.localhost (contraseña `admin`, cambiala en `docker/.env.local`).
- MCP: https://mcp.trefolio.localhost/mcp · https://mcp.trefolio.localhost/llms.txt
- El certificado es de la CA interna de Caddy: el navegador avisa la primera vez. Para confiar: `docker compose -f docker/compose.yml cp caddy:/data/caddy/pki/authorities/local/root.crt .` y agregarlo al llavero.

## Ver el pedido y la respuesta de cada llamada

En local `CAPTURE_BODIES=true` (en `docker/.env.local.example`) guarda el pedido y la respuesta completos de cada llamada durante 24 h. En el backend: **Llamadas** → columna **Detalle** → **ver**. El `l402` y el `credits_token` se muestran enmascarados.

En producción nunca se guarda: el servidor no arranca si `CAPTURE_BODIES=true` se combina con `SECRETS_SOURCE=ssm`. Para apagarlo en local, poné `CAPTURE_BODIES=false` en `docker/.env.local` y recreá orchestrator y backend.

## Pagar a mano (como un agente)

```bash
curl -sk -X POST https://mcp.trefolio.localhost/v1/pt_crypto_gains -H 'content-type: application/json' \
  -d '{"tax_year":2025,"trades":[{"date":"2024-06-01","side":"buy","asset":"BTC","quantity":1,"price":60000,"currency":"EUR"},{"date":"2025-05-31","side":"sell","asset":"BTC","quantity":1,"price":90000,"currency":"EUR"}]}' -i
# copiar invoice y macaroon del 402, y pagar desde la wallet del agente:
docker compose -f docker/compose.yml exec lnd-agent lncli --network=regtest --lnddir=/home/lnd/.lnd payinvoice --force <invoice>
# repetir el curl con: -H "Authorization: L402 <macaroon>:<payment_preimage>"
```

## Otros comandos

- `npm run docker:logs` — logs de orchestrator y backend.
- `npm run docker:down` — apaga (conserva datos). `npm run docker:reset` — borra volúmenes (DynamoDB, cadena regtest, canales); después `npm run docker:up`.
- `npm run test:dynamo` — corre el contrato de `Stores` contra DynamoDB Local.
- Después de cambiar código: `npm run build && docker compose -f docker/compose.yml up -d --build orchestrator backend`.

## Diferencias conocidas con prod

- Los tipos del BCE se piden a la API real (`data-api.ecb.europa.eu`); los tests unitarios usan fixtures.
- En prod el nodo es phoenixd: los endpoints de `PhoenixdNode` deben verificarse con su documentación antes de activar el cobro.
- Secretos por env en local; en prod `SECRETS_SOURCE=ssm` con prefijo `SSM_PREFIX`.
