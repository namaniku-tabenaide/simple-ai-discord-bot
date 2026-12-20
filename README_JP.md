# シンプルなAI Discordボット

Node.jsとdiscord.jsで構築されたDiscordボットです。ボットをメンションすると、そのメッセージが**OpenAI v1互換API**（`/v1/chat/completions`）に転送され、返答が元のメッセージへの**返信（リプライ）**として投稿されます。

## 機能

- `@BotName 質問内容` という形式で起動します（DMでも利用可能）。
- OpenAI互換のエンドポイントであれば何でも利用可能です（OpenAI、LM Studio、Ollama（v1モード）、vLLM、OpenRouterなど）。
- 負荷制御機能を搭載：ユーザーごとのクールダウン、ユーザーごとの重複リクエスト抑制、全体的な同時実行数制限、および出力トークン数上限（`max_tokens`）の設定が可能です。
- `SYSTEM_PROMPT`でボットの性格を設定可能（デフォルトでは、簡潔かつ明確に英語で回答するよう指示されています）。
- デフォルトで安全性を確保：LLMの出力に含まれるメンション構文（`<@id>`や`@everyone`など）が通知として送信されないように設定されています（`allowedMentions: { parse: [] }`）。ただし、質問者への返信通知は有効です（`repliedUser: true`）。
- 2000文字を超える回答は、自動的に分割されます（空行、改行、または文末で分割）。
- エラー発生時は、チャンネルには固定のメッセージのみが送信され、詳細なエラー内容はコンソールにのみ記録されます。

## セットアップ

### 1. Discordボットの作成

1. [Discord Developer Portal](https://discord.com/developers/applications)でアプリケーションを作成します。
2. 「Bot」タブからトークンを取得します（「Reset Token」ボタンを使用）。
3. 同じく「Bot」タブ内の「Privileged Gateway Intents」セクションで、**MESSAGE CONTENT INTENT**を有効にします。
4. 「OAuth2」>「URL Generator」にて、`bot`スコープを選択し、「Send Messages」、「Read Message History」、「View Channels」の権限にチェックを入れます。生成されたURLを使用して、ボットをサーバーに招待してください。

### 2. `.env`ファイルの作成

`.env`ファイルは、機密情報が含まれるため、このリポジトリには含まれていません（Gitの管理対象外＝`.gitignore`設定済みです）。対話型のセットアップウィザードを使用して作成します。

```
npm run setup
```

このウィザードはNode.jsの組み込みモジュールのみを使用するため、`npm install` を実行する前でも後でも動作します（`npm install` は `npm start` を実行する前にのみ必要です）。ウィザードでは、`DISCORD_TOKEN`、`OPENAI_BASE_URL`、`OPENAI_API_KEY`、`OPENAI_MODEL`、`SYSTEM_PROMPT` の入力を求められます。また、必要に応じて負荷制御用の数値（`MAX_TOKENS`、`MAX_CONCURRENT_REQUESTS`、`USER_COOLDOWN_MS`、`REQUEST_TIMEOUT_MS`）も設定できます。括弧内に表示されているデフォルト値を受け入れる場合は、Enterキーを押してください。数値の入力値は、ボットの起動時に適用される制限範囲内で検証されます。また、`.env.example` 内のコメントは、生成される `.env` ファイルにも引き継がれます。

すでに `.env` ファイルが存在する場合、ウィザードは上書きする前に確認を求めます。非対話型シェル（TTYがない環境、例：CI環境など）では確認のプロンプトは表示されず、`.env` ファイルが存在しない場合にのみ `.env.example` が `.env` にコピーされます（既存のファイルは変更されません）。

あるいは、手動で作成することも可能です。

```powershell
Copy-Item .env.example .env   # Windows / PowerShell
# cp .env.example .env        # macOS / Linux
```

その後、`.env` ファイルを開き、各項目に値を入力してください。

```
DISCORD_TOKEN=your_discord_bot_token
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_API_KEY=sk-...        (ローカルLLMを使用する場合は空のままにしてください)
OPENAI_MODEL=gpt-4o-mini
```

> **注:** セットアップ後に `.env` ファイルを編集する場合は、手動で行う必要があります。ウィザードは初回のみ使用します。

ローカルLLMの例:

| 環境 | OPENAI_BASE_URL | OPENAI_API_KEY |
|---|---|---|
| OpenAI | `https://api.openai.com/v1` | `sk-...` |
| | LM Studio | `http://localhost:1234/v1` | 空欄のままにする（Authorizationヘッダーは送信されません） |
| Ollama | `http://localhost:11434/v1` | 空欄のままにする（Authorizationヘッダーは送信されません） |

その他の環境変数については、[.env.example](.env.example) を参照してください（`SYSTEM_PROMPT`、`MAX_TOKENS`、`MAX_CONCURRENT_REQUESTS`、`USER_COOLDOWN_MS`、`REQUEST_TIMEOUT_MS`）。設定値が範囲外の場合は、デフォルト値が適用されます。

### 3. ボットの起動

```
npm install
npm start
```

以下のように表示されれば起動成功です：

```
[Ready] Logged in as BotName#0000.
[Config] model=gpt-4o-mini baseUrl=https://api.openai.com/v1
[Config] max_tokens=1024 max concurrent requests=3 cooldown=3000ms
Accepting mentions (`@BotName question`).
```

`npm run dev` を実行すると、`node --watch` モードで起動します（ファイルが変更されると自動的にボットが再起動します）。

## 使用方法

```
@bot Rustの所有権（ownership）について、わかりやすく説明して
```

ボットは「入力中」の表示を出した後、元のメッセージに対して返信します。メンションごとに個別に回答するため、会話の履歴（コンテキスト）は保持されません。

## セキュリティに関する注意点

- 回答テキスト内に `<@userID>` や `@everyone` が含まれていても、**通知として送信されることはありません**（プレーンテキストとして表示されます）。そのため、ボットに「全員にメンション（Mention Everyone）」の権限は不要です。
- ボットは元のメッセージに対する「返信」として回答するため、ユーザーには直接通知が届きます（`repliedUser: true`）。
- APIエラーの詳細（レスポンスボディなど）がチャンネルに投稿されることはありません。トラブルシューティングの際は、ボットのコンソールログを確認してください。
