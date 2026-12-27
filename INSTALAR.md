# Servidor alternativo API Inter — CA FINANCEIRO

Por que: o Supabase Edge nao apresenta o certificado mTLS do jeito que o Inter exige (token 400).
Este servidor Node apresenta cert+chave na conexao, como a documentacao do Inter pede.

## Onde rodar (escolher 1)
- Render.com (gratis p/ teste, dorme sem uso) ou Railway/VPS barata (sempre ligado).

## Passos (Carlos cadastra os segredos direto no host, nunca por mensagem)
1. Criar servico Web Node a partir desta pasta (start: node server.mjs).
2. Variaveis de ambiente no host:
   - INTER_CLIENT_ID / INTER_CLIENT_SECRET (os mesmos do Supabase)
   - INTER_CERT / INTER_KEY (conteudo PEM dos arquivos do zip do Inter)
   - API_TOKEN (senha inventada por Carlos p/ proteger este servidor)
3. Testar: GET /health -> {"ok":true}
4. Testar token: GET /token-teste com header x-api-token
5. Saldo: GET /saldo com header x-api-token

Somente leitura nesta etapa. Nenhum pagamento sem autorizacao expressa de Carlos.
