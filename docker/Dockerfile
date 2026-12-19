# Runs the same bundled Lambda handlers as prod behind a local Function URL adapter.
FROM node:22-slim
WORKDIR /app
COPY dist/ ./dist/
COPY tools/local-lambda.mjs ./tools/local-lambda.mjs
ENV NODE_ENV=production
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=3s --retries=20 CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "node tools/local-lambda.mjs dist/$APP/index.mjs 3000"]
