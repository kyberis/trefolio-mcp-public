# Despliegue en AWS

`mcp.trefolio.com` y `backend.trefolio.com` corren en AWS Lambda detrás de CloudFront, con DynamoDB, en eu-west-1. Los sats llegan a phoenixd en la máquina del operador (`docs/phoenixd-setup.md`). La infraestructura está en `infra/` (AWS CDK).

```
agente ──HTTPS──> CloudFront (mcp.trefolio.com) ──x-origin-verify──> Lambda orchestrator ──> DynamoDB
                     └─ función viewer: x-trefolio-viewer-ip            └──Access token──> ln.trefolio.com (Cloudflare Tunnel) ──> phoenixd
operador ─HTTPS──> CloudFront (backend.trefolio.com) ──────────────> Lambda backend ──> DynamoDB
```

Costo esperado: 0 USD dentro de la capa gratuita. Hay alertas de presupuesto a 1 y 5 USD.

## 1. Nodo Lightning listo

Sigue `docs/phoenixd-setup.md` completo, **incluido el paso 7 (abrir el canal)**. Hasta que exista el canal, los pagos chicos de los agentes se pierden como fee credit.

## 2. CLI de AWS con SSO

```bash
brew install awscli
aws configure sso          # perfil: trefolio, región: eu-west-1
aws sts get-caller-identity --profile trefolio
```

Las credenciales SSO duran unas horas. Si un comando falla con `Token has expired`, vuelve a entrar con `aws sso login --profile trefolio`.

## 3. Bootstrap de CDK (una vez por cuenta)

Se necesitan las dos regiones: el certificado de CloudFront vive en us-east-1.

```bash
ACCOUNT=$(aws sts get-caller-identity --profile trefolio --query Account --output text)
npx -w infra cdk bootstrap aws://$ACCOUNT/eu-west-1 aws://$ACCOUNT/us-east-1 --profile trefolio
```

## 4. Secretos en SSM

```bash
npm run aws:secrets -- --profile trefolio --dry-run   # muestra qué haría
npm run aws:secrets -- --profile trefolio
```

El script genera `L402_ROOT_KEY`, `SESSION_SECRET`, `IP_HASH_SALT` y `ORIGIN_VERIFY`, y te pide sin mostrarlos:
- `ADMIN_PASSWORD`: la contraseña del backend. Usa una larga.
- `PHOENIXD_URL`: Enter para `https://ln.trefolio.com`.
- `PHOENIXD_PASSWORD`: `http-password-limited-access` de `~/.phoenix/phoenix.conf`. **Nunca** `http-password`.
- `CF_ACCESS_CLIENT_ID` y `CF_ACCESS_CLIENT_SECRET`: el token de servicio de Cloudflare Access.

Volver a correrlo no regenera los secretos aleatorios. Para cambiar uno de los que pide, corre el script y escribe el valor nuevo; Enter mantiene el actual.

## 5. Desplegar

```bash
aws sso login --profile trefolio
AWS_PROFILE=trefolio ALERT_EMAIL=<email de alertas> npm run infra:diff     # revisar
AWS_PROFILE=trefolio ALERT_EMAIL=<email de alertas> npm run infra:deploy
```

El primer deploy **se queda esperando** a que el certificado se valide. Mientras espera, en otra terminal:

```bash
CERT=$(aws acm list-certificates --region us-east-1 --profile trefolio \
  --query "CertificateSummaryList[?DomainName=='mcp.trefolio.com'].CertificateArn" --output text)
aws acm describe-certificate --region us-east-1 --profile trefolio --certificate-arn "$CERT" \
  --query "Certificate.DomainValidationOptions[].ResourceRecord" --output table
```

Carga esos 2 registros CNAME en Cloudflare (*DNS → Records*) con el proxy **apagado (DNS only, nube gris)**. ACM valida en unos minutos y el deploy sigue solo.

Te van a llegar dos mails a la dirección de alertas: la confirmación de la suscripción SNS (aceptala para recibir las alarmas) y, si se dispara, el aviso de presupuesto.

## 6. DNS de los sitios

Al terminar, el deploy imprime `orchestratorCname` y `backendCname` (dominios `dxxxx.cloudfront.net`). En Cloudflare:

| Tipo | Nombre | Destino | Proxy |
|------|--------|---------|-------|
| CNAME | `mcp` | `orchestratorCname` | **DNS only (gris)** |
| CNAME | `backend` | `backendCname` | **DNS only (gris)** |

Con la nube naranja, CloudFront vería las IPs de Cloudflare: todos los agentes compartirían prueba gratis y rate limit, y un bloqueo los bloquearía a todos.

## 7. Verificar

```bash
curl -s https://mcp.trefolio.com/healthz                                   # {"ok":true}
curl -s https://mcp.trefolio.com/llms.txt | head -5
curl -s -o /dev/null -w "%{http_code}\n" <orchestratorFunctionUrl>llms.txt # 403: solo entra CloudFront
```

1. Entra a https://backend.trefolio.com con `ADMIN_PASSWORD`.
2. Factura real desde la Lambda (prueba túnel + Access + phoenixd):
   ```bash
   curl -s https://mcp.trefolio.com/v1/buy_credits -H 'content-type: application/json' -d '{"amount_sats":1000}'
   ```
   Debe devolver una `invoice` `lnbc...`. Si da `payments_unavailable`, revisa los logs: `aws logs tail /aws/lambda/<orchestratorFn> --profile trefolio --region eu-west-1 --since 10m`.
3. Paga esa factura desde tu wallet, llama a `get_balance` con el `credits_token`, y después a `pt_crypto_gains` con ese token.
4. En el backend → *Clientes*: el cliente nuevo debe corresponder a tu IP pública real (`curl -s https://ifconfig.me`), no a una IP de Cloudflare.
5. En *Pagos* aparece la compra de créditos.

## 8. Actualizar

```bash
git pull && npm ci && npm test
AWS_PROFILE=trefolio ALERT_EMAIL=<email de alertas> npm run infra:deploy
```

`infra:deploy` reconstruye `dist/` y sube solo lo que cambió. La tabla está protegida contra borrado (`RETAIN` + deletion protection): ni `cdk destroy` la borra.

## Rotar el secreto de origen

```bash
aws ssm put-parameter --profile trefolio --region eu-west-1 --name /trefolio-mcp/prod/ORIGIN_VERIFY \
  --type String --overwrite --value "$(openssl rand -hex 32)"
AWS_PROFILE=trefolio ALERT_EMAIL=<email de alertas> npm run infra:deploy   # CloudFront toma el valor nuevo
```

Entre que se actualiza SSM y CloudFront, las Lambdas que arranquen de nuevo pueden responder 403 durante unos minutos.

## Costos que pueden aparecer

- **CloudFront, Lambda, DynamoDB provisionado (20/20) y SNS:** capa gratuita.
- **SSM Parameter Store estándar:** gratis.
- **CloudWatch Logs:** 7 días de retención. Los logs de las dos Lambdas internas de CDK (referencias entre regiones) no vencen, pero solo escriben al desplegar.
- **Route 53:** no se usa (el DNS está en Cloudflare).
