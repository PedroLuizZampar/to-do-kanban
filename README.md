# 📋 Kanban de Tarefas

Sistema Kanban completo com interface moderna e funcionalidades avançadas. Desenvolvido com Node.js, Express, PostgreSQL e frontend vanilla JavaScript.

## ✨ Funcionalidades Principais

### 🔐 Sistema de Autenticação
- **Registro e Login** com criptografia bcrypt
- **Sistema de sessões** com middleware de autenticação
- **Perfis de usuário** com upload de avatar
- **Compartilhamento de quadros** entre usuários

### 📋 Gestão de Quadros e Tarefas
- **Múltiplos quadros** por usuário com controle de acesso
- **Colunas personalizáveis** com cores e descrições
- **Tarefas** com sistema completo de CRUD
- **Sistema de tags** com cores e gerenciamento
- **Subtarefas** com checklist e progresso visual
- **Anexos** com upload de imagens e arquivos

### ⏰ Sistema de Prazos
- **Prazos com data e hora** para tarefas
- **Indicadores visuais** de status:
  - 🟢 **Verde**: No prazo
  - 🟡 **Amarelo**: Próximo do vencimento (60% do tempo decorrido)
  - 🔴 **Vermelho**: Atrasado
- **Templates com prazos automáticos** (dias + horas/minutos)

### 📝 Campo de Descrição
- **Campo de texto simples** para descrições de tarefas
- **Interface limpa** e focada na funcionalidade
- **Edição direta** sem formatação complexa

### 🎨 Interface e UX
- **Drag & Drop** para reordenação de colunas e tarefas
- **Design responsivo** e moderno
- **Atalhos de teclado** (Alt+N, Alt+C, Alt+T, etc.)
- **Modais empilháveis** com navegação intuitiva
- **Indicadores de progresso** em subtarefas
- **Sistema de notificações** e convites
 - **Busca global instantânea** de cartões (Ctrl+/)
 - **Filtros por coluna** (tags, prazo, ordenação por título/prazo/criação)
   - Badge numérica no botão indicando quantidade de critérios ativos

### 🗂️ Templates
- **Templates de tarefas** para agilizar criação
- **Subtarefas automáticas** a partir de templates
- **Prazos calculados automaticamente** baseados em dias e horas
- **Reutilização** de estruturas de tarefas comuns

## 🚀 Tecnologias

- **Backend**: Node.js, Express.js
- **Banco de Dados**: PostgreSQL com migrações automáticas
- **Frontend**: HTML5, CSS3, JavaScript vanilla
- **Autenticação**: bcrypt, express-session
- **Upload**: Multer para arquivos e avatares
- **Comunicação**: RESTful API

## 📦 Instalação

### Pré-requisitos
- Node.js 18+
- PostgreSQL 13+

### Configuração Rápida

1. **Clone o repositório**:
   ```bash
   git clone https://github.com/PedroLuizZampar/to-do-kanban.git
   cd to-do-kanban
   ```

2. **Instale dependências**:
   ```bash
   npm install
   ```

3. **Configure o banco** (opcional - crie `.env`):
   ```env
   DB_HOST=localhost
   DB_USER=postgres
   DB_PASSWORD=sua_senha
   DB_NAME=kanban
   DB_PORT=5432
   PORT=3000
   ```

4. **Execute setup automático**:
   ```bash
   npm run db:setup
   ```

5. **Inicie a aplicação**:
   ```bash
   npm start
   ```

6. **Acesse**: http://localhost:3000

### Instalação Automática (Windows)
```powershell
./scripts/install.ps1          # Produção
./scripts/install.ps1 -Dev     # Desenvolvimento
```

## 🎯 Como Usar

### Primeiros Passos
1. **Crie uma conta** ou faça login
2. **Crie seu primeiro quadro** 
3. **Adicione colunas** (A Fazer, Em Progresso, Concluído)
4. **Crie tarefas** com descrições ricas e prazos
5. **Arraste e solte** para organizar

### Busca Global
A nova barra de busca (atalho `Ctrl + /`) filtra instantaneamente os cartões por:
- Título
- Descrição
- Nome de tags

O estado da busca é salvo por quadro (persistência em `localStorage`).

### Filtros por Coluna
Em cada coluna há um botão de filtro (ícone de funil). Quando filtros estão ativos o botão fica destacado.

Opções disponíveis:
- Tags (todas as selecionadas devem estar presentes)
- Prazo: Atrasadas, Hoje, Esta semana, Sem prazo
- Ordenação: Posição (padrão), Título, Prazo, Criação (Asc/Desc)

Você pode:
- Aplicar múltiplos filtros combinados
- Limpar filtros da coluna (botão "Limpar")
- Limpar busca global clicando no X do campo

Os filtros também são persistidos por quadro.

Ao ativar filtros o botão ganha um destaque e uma badge com a contagem:
- Cada tag selecionada conta 1
- Critério de prazo (≠ "Qualquer") conta 1
- Ordenação customizada (campo != posição ou direção != asc) conta 1

### Prazos e Templates
- **Defina prazos** com data e hora específicas
- **Crie templates** com prazos automáticos (ex: +3 dias, +2 horas)
- **Acompanhe status** pelos indicadores coloridos nos cartões

## ☁️ Deploy (Vercel + Neon)

O app roda na **Vercel**: o frontend (`client/`) é servido pela CDN e a API Express roda como função serverless
(`api/index.js` → `server/app.js`). Não há servidor "dormindo" como no plano gratuito do Render.

- `vercel.json` define: build = `npm run db:setup` (aplica as migrações idempotentes a cada deploy),
  saída estática = `client/` e reescrita de `/api/*` para a função.
- Variáveis de ambiente na Vercel: `DATABASE_URL` (string de conexão do Neon) e `JWT_SECRET`.
- Localmente nada muda: `npm start` continua subindo o servidor em `http://localhost:3000`.

## 🤖 Servidor MCP (integração com o Claude / migração do Trello)

O próprio app expõe um servidor **MCP** (Model Context Protocol) em `/api/mcp`, via Streamable HTTP (stateless).

**Com login (recomendado, igual aos conectores oficiais):** em **Perfil → Conectar ao Claude → Com login**, copie
`https://<seu-dominio>/api/mcp` e cole em **Claude → Configurações → Conectores → Adicionar conector personalizado**.
Ao clicar em *Conectar*, abre a tela de login do Kanban (`/authorize.html`); depois de *Permitir acesso* o Claude
recebe um token OAuth. O app implementa OAuth 2.1 com PKCE e registro dinâmico de clientes
(`/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, `/api/oauth/register|authorize|token|revoke`).
Os apps conectados aparecem no perfil e podem ser desconectados a qualquer momento.

**Com token (Claude Code, Claude Desktop, outros clientes):** em **Perfil → Conectar ao Claude → Com token**, gere um
token pessoal `kbn_...` (no banco fica só o hash). O perfil mostra os comandos prontos, por exemplo:
`claude mcp add --transport http kanban https://<seu-dominio>/api/mcp --header "Authorization: Bearer kbn_..."`.
Gerar um novo token invalida o anterior; **Revogar** corta o acesso imediatamente.

Com o conector do Trello também ativo, peça por exemplo:
   *"Migre meu quadro X do Trello para o meu Kanban, com etiquetas, checklists e comentários."*

Ferramentas disponíveis: `list_boards`, `get_board`, `get_task`, `search_tasks`, `create_board`, `update_board`,
`create_column`, `update_column`, `delete_column`, `create_tag`, `create_task`, `update_task`, `move_task`,
`delete_task`, `add_subtasks`, `update_subtask` e `import_board` (importa um quadro inteiro numa única transação:
listas → colunas, cartões → tarefas, etiquetas → tags com as cores do Trello, checklists → subtarefas,
comentários e links → fim da descrição, descrições Markdown → HTML do editor).

## 🔧 Estrutura do Projeto

```
to-do-kanban/
├── api/
│   └── index.js        # Entrada da função serverless (Vercel)
├── server/
│   ├── mcp/            # Servidor MCP (ferramentas, token, rota)
│   ├── controllers/     # Lógica de negócio
│   ├── models/         # Acesso ao banco
│   ├── routes/         # Rotas da API
│   ├── middleware/     # Autenticação
│   └── utils/          # Utilitários
├── client/
│   ├── js/            # JavaScript frontend
│   ├── css/           # Estilos
│   └── *.html         # Páginas
├── database/
│   ├── schema.postgres.sql    # Schema do banco
│   └── migrations.postgres.sql # Migrações
└── scripts/           # Scripts de instalação
```
---

**Desenvolvido por [Pedro Luiz Zampar](http://github.com/PedroLuizZampar)**