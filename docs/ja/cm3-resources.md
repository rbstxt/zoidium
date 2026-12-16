# CM3 ランタイムリソースの取得

Zoidium は Clipmaker Gen3 (CM3) を取り巻く外部の拡張レイヤーです。リポジトリーには Zoidium 独自のコードだけを置きます。CM3 ランタイム (HTML ページ、JavaScript バンドル、ワーカー、シェーダー、テクスチャなど) は、マシン上の Git で無視されるキャッシュ `.zoidium-resources/` にあります。それらのファイルをコミットしたり、Issue や Pull Request に添付したり、公開の場所へアップロードしたりしないでください。

キャッシュを用意する方法は 3 つあります。この順番で試してください。

## 1. Panzoid から取得する

```bash
pnpm run setup
```

このコマンドは、設定済みの CM3 ページとそれらが参照するすべてのリソースを取得します。成功したら完了です。`pnpm run web`、`pnpm run dev`、各ビルドはこれ以降キャッシュを再利用します。

Panzoid のページの前にブラウザーチェックがある場合、ページがブラウザーチェックの後ろにある (HTTP 403) というメッセージで失敗します。ツールはそのチェックを回避しようとしません。代わりに下のいずれかの方法を使ってください。

## 2. メンテナーからスナップショットを復元する

メンテナーは、テスト済み CM3 ランタイムのプライベートなスナップショットを保持しています。プライベートな経路でメンテナーにスナップショットファイル (`*.zcs`) を依頼し、次を実行します:

```bash
pnpm run cm3:restore -- --from=/path/to/cm3-snapshot.zcs
```

復元は、キャッシュを置き換える前に全ファイルのサイズと SHA-256、およびキャッシュメタデータを確認します。その後、スナップショットがいつ作成されたか (何日前か)、どのソースページから構築されたか、どの CM3 ランタイムファイルを固定しているか (Clipmaker と Video Editor のエントリースクリプト、リソース数、コンテンツハッシュ) を表示します。30 日より古いスナップショットや、作成時刻が不明なスナップショットも警告を表示します。警告で復元が失敗することはありません。スナップショットにフォールバックするビルドも同じ概要を表示します。古いスナップショットを拒否するには、`ZOIDIUM_CM3_SNAPSHOT_STRICT_AGE=1` を設定します。鮮度のしきい値を変えるには、`ZOIDIUM_CM3_SNAPSHOT_MAX_AGE_DAYS` に日数を設定します (既定は 30)。スナップショットファイルは非公開に保ち、復元したら削除してください。

スナップショットを復元せずに確認するには:

```bash
node tools/cm3-snapshot.js --info=/path/to/cm3-snapshot.zcs
```

ローカルファイルの場合、このコマンドはそのファイルだけを読み取り、ネットワークには触れません。

R2 の認証情報を持つメンテナーは、バケットから直接復元できます:

```bash
ZOIDIUM_R2_ACCOUNT_ID=... ZOIDIUM_R2_ACCESS_KEY_ID=... ZOIDIUM_R2_SECRET_ACCESS_KEY=... \
  pnpm run cm3:restore -- --from=r2://zoidium-cm3-cache/cm3-snapshot.zcs
```

## 3. 2 つのページを自分のブラウザーで保存する

ブラウザーチェックの後ろにあるのは 2 つの HTML ページだけです。それらが参照するファイルは通常どおりダウンロードできます。自分で通常のブラウザーでページを開き、残りの取得をツールに任せられます。

1. 通常使うブラウザーで各ページを開き、エディターが読み込まれるまで待ちます (ブラウザーチェックは自動で通過するか、人間であることの確認を求めます):
   - <https://panzoid.com/legacy/gen3/clipmaker.html>
   - <https://panzoid.com/legacy/gen3/videoeditor.html>
2. 各ページのソース表示を開き、ファイルとして保存します。「Webpage, Complete」ではなくソース表示を保存してください。ツールはサーバーが送ったとおりのページを必要とします:
   - Chrome、Edge、Brave: `view-source:https://panzoid.com/legacy/gen3/clipmaker.html` を開き、Ctrl+S (macOS では Cmd+S) を押して `clipmaker.html` として保存します。
   - Firefox: 同じ `view-source:` アドレスを開き、File > Save Page As を選びます。
   - `videoeditor.html` についても同じ手順を繰り返します。
3. 保存したページからキャッシュを構築します:

   ```bash
   pnpm run setup -- --page-html=/path/to/clipmaker.html --video-editor-html=/path/to/videoeditor.html
   ```

   ファイルがエディターではなくブラウザーチェックのページ (「Just a moment...」) の場合、ツールはそれを拒否します。ページをもう一度開き、エディターを待ってからソース表示を保存し直してください。
4. 終わったら保存した HTML ファイルを削除します。それらは CM3 のファイルであり、リポジトリーに残してはいけません。

## 開発サーバーは変更をライブで反映する

`pnpm run web` と `pnpm run dev` は、Zoidium 独自のファイルをチェックアウトからライブで配信します。プラグインバンドルとレジストリーはソースからメモリー内で再構築され、ステージング済みフォントプリセットとコミュニティーランタイムソースはリポジトリーから再読み込みされ、ドキュメントは既存の新しいドキュメントビルドから配信されます。追加、変更、削除は、サーバーを再起動せずに次のブラウザー再読み込みで表示されます。再構築に失敗した場合は最後の正常なバイトを配信し続け、エラーをログに記録します。起動時にドキュメントビルドが失敗しても、サーバーは `/docs` なしで起動し、再構築方法をログに記録します。`--no-watch` を渡すと、事前のファイル監視を無効にします。要求は引き続きソースから再構築されます。

## デプロイはランタイムをどう取得するか

Cloudflare Pages のビルドはキャッシュなしで開始します。`wrangler.jsonc` が `ZOIDIUM_CM3_SNAPSHOT` (`r2://zoidium-cm3-cache/cm3-snapshot.zcs`) と `ZOIDIUM_R2_ACCOUNT_ID` を設定します。R2 のアクセスキーペア (`ZOIDIUM_R2_ACCESS_KEY_ID`、`ZOIDIUM_R2_SECRET_ACCESS_KEY`) は、Pages プロジェクトに暗号化されたシークレットとして保存します。プロジェクトは Wrangler 設定ファイルを使うため、ダッシュボードで入力した平文変数は無視されます。シークレットでない値は `wrangler.jsonc` に保持してください。ビルドは Panzoid から取得する代わりにそのスナップショットを復元します。そのため、Panzoid がページを変更したりブロックしたりしても、デプロイはテスト済みの固定ランタイムを使います。

デスクトップリリースのワークフロー (`.github/workflows/release.yml`) は同じスナップショットを復元します。ワークフロー内で `ZOIDIUM_CM3_SNAPSHOT` と `ZOIDIUM_R2_ACCOUNT_ID` を設定し、キーペアを GitHub Actions リポジトリーシークレットの `ZOIDIUM_R2_ACCESS_KEY_ID` と `ZOIDIUM_R2_SECRET_ACCESS_KEY` から読み取ります。`zoidium-cm3-cache` にスコープされた読み取り専用 R2 トークンで足ります。`ZOIDIUM_CM3_SNAPSHOT` が設定されている場合、`pnpm run desktop:build` は Panzoid から取得する代わりに有効なキャッシュまたはそのスナップショットを使います。設定されていない場合、ビルドは常に新しいグラフを取得します。

検証のワークフロー (`.github/workflows/verify.yml`) も、同じシークレットでスナップショットを復元してから `pnpm run verify` を実行します。多くのテストが CM3 のファイルを使うためです。`dev` への push ごとに動き、リリースのワークフローもビルドの前にこれを実行します。

## スナップショットを更新する (メンテナー向け)

Panzoid が新しい CM3 バージョンを公開したとき、または保存したページからキャッシュを再構築したとき:

1. キャッシュを更新し (`pnpm run setup`、または上記の方法 3)、Zoidium をそれに対してテストします (`pnpm run verify`、`pnpm run web`)。
2. キャッシュを書き出してプライベートバケットへアップロードします:

   ```bash
   ZOIDIUM_R2_ACCOUNT_ID=... ZOIDIUM_R2_ACCESS_KEY_ID=... ZOIDIUM_R2_SECRET_ACCESS_KEY=... \
     pnpm run cm3:export -- --output=r2://zoidium-cm3-cache/cm3-snapshot.zcs
   ```

   認証情報がない場合はローカルファイルへ書き出し、バケットを所有するアカウントでログイン済みの Wrangler でアップロードします:

   ```bash
   pnpm run cm3:export -- --output=/tmp/cm3-snapshot.zcs
   pnpm exec wrangler r2 object put zoidium-cm3-cache/cm3-snapshot.zcs --file=/tmp/cm3-snapshot.zcs --remote
   ```

3. 新しいデプロイを起動し、更新されたスナップショットを取得させます。

書き出しは、作成時刻、ソースページの URL、検出した CM3 エントリースクリプト、リソース数とサイズ、コンテンツハッシュをスナップショット内に記録し、その概要を表示します。復元、`--info`、スナップショットにフォールバックするビルドも、その概要をスナップショットの経過日数とともに表示します。

現在の Zoidium が構築したキャッシュから作成したスナップショットには 2 つの元のページも含まれるため、後の Zoidium バージョンは Panzoid に接続せずにそのスナップショットからキャッシュを再構築できます。
