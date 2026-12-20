# Despliegue en AWS

`mcp.trefolio.com` y `backend.trefolio.com` corren en AWS Lambda detrás de CloudFront, con DynamoDB, en eu-west-1. Los sats llegan a phoenixd en la máquina del operador (`docs/phoenixd-setup.md`). La infraestructura está en `infra/` (AWS CDK).

```
agente ──HTTPS──> CloudFront (mcp.trefolio.com) ──x-origin-verify──> Lambda orchestrator ──> DynamoDB
                     └─ función viewer: x-trefolio-viewer-ip            └──Access token──> ln.trefolio.com (Cloudflare Tunnel) ──> phoenixd
operador ─HTTPS──> CloudFront (backend.trefolio.com) ──────────────> Lambda backend ──> DynamoDB
```

Costo esperado: 0 USD dentro de la capa gratuita. Hay alertas de presupuesto a 1 y 5 USD.

> **Solo en tu app Terminal**, no con `!` dentro de Claude Code: lo que ese comando imprime queda en la conversación. Esto vale para los pasos 2, 4 y 5: piden datos interactivos o secretos.

## 1. Nodo Lightning listo

Sigue `docs/phoenixd-setup.md` completo, **incluido el paso 7 (abrir el canal)**. Hasta que exista el canal, los pagos chicos de los agentes se pierden como fee credit.

## 2. CLI de AWS con SSO 🔒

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

## 4. Secretos en SSM 🔒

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

## 5. Desplegar 🔒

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

1. **`Authorization` llega a la Lambda** (sin esto, los clientes L402 estándar pagan y reciben otra factura):
   ```bash
   curl -s https://mcp.trefolio.com/v1/pt_crypto_gains -H 'authorization: L402 x:y' -H 'content-type: application/json' \
     -d '{"tax_year":2025,"trades":[{"date":"2024-06-01","side":"buy","asset":"BTC","quantity":1,"price":60000,"currency":"EUR"},{"date":"2025-05-31","side":"sell","asset":"BTC","quantity":1,"price":90000,"currency":"EUR"}]}'
   ```
   Debe decir `"error":"payment_invalid","message":"macaroon signature is invalid"`. Si dice `payment_required` con una factura, CloudFront descartó el header: no abras el servicio y revisa la cache policy `AuthorizationPassThrough` de `infra/lib/platform-stack.ts`.
2. Entra a https://backend.trefolio.com con `ADMIN_PASSWORD`.
3. Factura real desde la Lambda (prueba túnel + Access + phoenixd):
   ```bash
   curl -s https://mcp.trefolio.com/v1/buy_credits -H 'content-type: application/json' -d '{"amount_sats":1000}'
   ```
   Debe devolver una `invoice` `lnbc...`. Si da `payments_unavailable`, revisa los logs: `aws logs tail /aws/lambda/<orchestratorFn> --profile trefolio --region eu-west-1 --since 10m`.
4. Paga esa factura desde tu wallet, llama a `get_balance` con el `credits_token`, y después a `pt_crypto_gains` con ese token.
5. En el backend → *Clientes*: el cliente nuevo debe corresponder a tu IP pública real (`curl -s https://ifconfig.me`), no a una IP de Cloudflare.
6. En *Pagos* aparece la compra de créditos.

## 8. Actualizar

```bash
git pull && npm ci && npm test
AWS_PROFILE=trefolio ALERT_EMAIL=<email de alertas> npm run infra:deploy
```

`infra:deploy` reconstruye `dist/` y sube solo lo que cambió. La tabla está protegida contra borrado (`RETAIN` + deletion protection): ni `cdk destroy` la borra.

## Si el primer deploy falla y hace rollback

La tabla tiene nombre fijo y está protegida, así que queda creada aunque el stack se revierta, y el reintento falla con `trefolio-mcp already exists`. Si es el **primer** deploy (la tabla está vacía):

```bash
aws dynamodb update-table --profile trefolio --region eu-west-1 --table-name trefolio-mcp --no-deletion-protection-enabled
aws dynamodb delete-table --profile trefolio --region eu-west-1 --table-name trefolio-mcp
AWS_PROFILE=trefolio ALERT_EMAIL=<email de alertas> npm run infra:deploy
```

Nunca hagas esto con la tabla de producción en uso: ahí están los créditos de los clientes.

## Rotar el secreto de origen

```bash
aws ssm put-parameter --profile trefolio --region eu-west-1 --name /trefolio-mcp/prod/ORIGIN_VERIFY \
  --type String --overwrite --value "$(openssl rand -hex 32)"
AWS_PROFILE=trefolio ALERT_EMAIL=<email de alertas> npm run infra:deploy -- -c originVersion=$(date +%Y%m%d%H%M)
```

El `originVersion` nuevo fuerza entornos Lambda nuevos, que leen el secreto nuevo. Sin él, las Lambdas ya calientes seguirían esperando el valor viejo y responderían 403 hasta reciclarse (puede tardar horas). Igual hay unos minutos de 403 mientras CloudFront propaga el cambio: rota en un horario tranquilo.

## Despliegue automático (GitHub Actions)

Cada push a `main` que pasa las pruebas se despliega solo (job `deploy` de `.github/workflows/ci.yml`). GitHub entra a AWS por OIDC, sin claves guardadas: el rol `trefolio-mcp-github-deploy` solo lo puede asumir un workflow de `kyberis/trefolio-mcp` en `main`, por una hora, y solo puede asumir los roles del bootstrap de CDK. CI despliega `TrefolioMcpCerts` y `TrefolioMcp`; nunca el stack del rol.

Puesta en marcha (una vez):

1. Desplegar el stack del rol desde tu Terminal (crea IAM): `npm run infra:deploy` ya lo incluye (`--all`). Anotá el output `TrefolioMcpDeploy.DeployRoleArn`.
2. Cargar dos secrets en el repo:
   ```bash
   gh secret set AWS_DEPLOY_ROLE_ARN --repo kyberis/trefolio-mcp   # pegá el DeployRoleArn
   gh secret set ALERT_EMAIL --repo kyberis/trefolio-mcp           # el email de alertas
   ```
3. Mergear a `main`. El job `deploy` aparece en la pestaña Actions.

El rol confía en el sujeto inmutable del repo (`owner@id/repo@id`, ver `gh api repos/kyberis/trefolio-mcp/actions/oidc/customization/sub`). Para otro repo, redesplegá con `-c githubRepo=owner/repo -c githubSubject=owner@id/repo@id`.

Lo que CI no toca: phoenixd en la Mac, los secretos de SSM y los registros de Cloudflare.

## Corte por costo (kill switch)

Si el gasto real del mes pasa **10 USD**, AWS Budgets publica en el topic `CostKillSwitch`. Una Lambda pone en 0 la concurrencia de las dos funciones y el servicio deja de responder (CloudFront devuelve errores, sin invocar Lambda). Llega un mail a la dirección de alertas.

Budgets se evalúa más o menos una vez por día: es un tope para un mes desbocado, no un corte en tiempo real. Para eso están las alarmas `*InvocationSpike`, que avisan en minutos si hay más de 3000 invocaciones del orquestador (o 600 del backend) en 5 minutos.

Para reactivar, una vez entendida la causa:

```bash
for f in $(aws cloudformation describe-stack-resources --profile trefolio --region eu-west-1 --stack-name TrefolioMcp \
  --query "StackResources[?ResourceType=='AWS::Lambda::Function' && !contains(LogicalResourceId,'killSwitch') && !contains(LogicalResourceId,'CrossRegion')].PhysicalResourceId" --output text); do
  aws lambda delete-function-concurrency --profile trefolio --region eu-west-1 --function-name "$f"
done
```

El corte vuelve a dispararse si el gasto sigue por encima de 10 USD ese mes: subí `KILL_AT_USD` en `infra/lib/platform-stack.ts` y redesplegá si de verdad hace falta.

## Costos que pueden aparecer

- **CloudFront, Lambda, DynamoDB provisionado (20/20) y SNS:** capa gratuita.
- **SSM Parameter Store estándar:** gratis.
- **CloudWatch Logs:** 7 días de retención. Los logs de las dos Lambdas internas de CDK (referencias entre regiones) no vencen, pero solo escriben al desplegar.
- **Route 53:** no se usa (el DNS está en Cloudflare).
