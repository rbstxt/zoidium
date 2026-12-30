# ZSMB

ZSMB は、依存関係のない WebGL モーションブラーライブラリです。2 つのフレームの動きを 1 つの CPU スレッドで推定し、GPU で方向のあるラインブラーを作ります。

オリジナルの ZSMB は smokeartz が作りました。これは、そのエンジンを Zoidium で使用するものです。

## クイックスタート

`zsmb.js` をページと同じ場所にコピーします。WebGL コンテキストと出力サイズごとに 1 つのインスタンスを作ります。次の例は、アップロード済みの `current` と `previous` テクスチャがある場合の呼び出しです。

```html
<script src="zsmb.js"></script>
<script>
	const canvas = document.querySelector("canvas");
	const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
	const blur = createZSMB(gl, { width: canvas.width, height: canvas.height });

	blur.render({
		current,
		previous,
		output: null,
		amount: 0.5,
		sensitivity: 0.7,
		quality: "half",
	});
</script>
```

完全なページは `example.html` にあります。ビルドもサーバーも不要です。

## API

`createZSMB(gl, { width, height })` は、`render`、`resize`、`dispose` を持つオブジェクトを返します。`width` と `height` は 6 以上の整数です。コンテキストが浮動小数点モーションフィールドに対応しない場合は、明確なエラーを返します。

`render` の引数は次のとおりです。

| 名前 | 初期値 | 意味 |
| --- | --- | --- |
| `current` | 必須 | 表示する RGBA8 `WebGLTexture`。 |
| `previous` | 必須 | 前または後の隣接フレームの RGBA8 `WebGLTexture`。 |
| `output` | `null` | 出力先の `WebGLFramebuffer`。`null` は canvas に描画します。 |
| `amount` | `0.5` | 0 から 10 のブラー長。 |
| `sensitivity` | `0.7` | 0 から 1 の動き検出の反応。 |
| `quality` | `"half"` | `"full"`、`"half"`、`"quarter"`、`"eighth"`。 |

入力テクスチャは、作成時または `resize` で指定したサイズと同じにします。`output` の color attachment も同じサイズにします。premultiplied alpha テクスチャを使います。`output` の color attachment に `current` または `previous` を使わないでください。

`resize(width, height)` は出力サイズを変えます。`dispose()` は、このインスタンスが作ったすべての WebGL オブジェクトを削除します。

## 品質とコスト

`quality` は動き解析のサイズだけを変えます。出力解像度は変わりません。`"half"` はソース幅の 1/8 で解析します。`"quarter"` は 1/16、`"eighth"` は 1/32 です。

推定は同期処理で、1 つの CPU スレッドを使います。Apple M-series での 1 回の推定時間は次のとおりです。

| 解析サイズ | 時間 |
| --- | ---: |
| 240 x 135 | 約 3 ms |
| 480 x 270 | 約 10 ms |
| 960 x 540 | 約 39 ms |
| 1920 x 1080 | 約 177 ms |

この時間には、テクスチャの読み戻し、モーションフィールドのアップロード、ライン再構成は含みません。

## 制限

推定は `render` を呼んだスレッドをブロックします。大きな解析サイズは、1 フレームに使える時間を超える場合があります。

推定は隣接する 2 つのフレームを比較します。現在のフレームで隠れている内容は再構成できません。再構成は方向のあるモーションブラーの近似であり、サブフレームごとの位置を物理的に描画するものではありません。

低い品質では解析する細部が減ります。小さい、または細い動く形の動きは、弱くなったり変わったりする場合があります。

## ブラウザー要件

WebGL 1 または WebGL 2 が必要です。フラグメントシェーダーは高精度の浮動小数点演算を使います。入力はフレームバッファーの color attachment として使える RGBA8 テクスチャにします。

モーションフィールドには浮動小数点テクスチャを使います。フィルター可能な 32-bit 浮動小数点テクスチャを優先し、16-bit 浮動小数点テクスチャにフォールバックします。フィルターできない場合は最近傍補間を使います。32-bit と 16-bit のどちらの浮動小数点テクスチャも使えないコンテキストでは、`createZSMB` が明確なエラーを返します。

## ビルド

エンジンの唯一のソースは `plugins/smart-motion-blur-lite/` にあります。入力ファイルを変えた後、次のコマンドを実行します。

```bash
node zsmb/build.js
```

生成物は `zsmb/zsmb.js` で、リポジトリーにコミットします。`pnpm run check:zsmb` で新しさを確認できます。

## ライセンス

MIT。オリジナルの ZSMB は smokeartz が作りました。これは、そのエンジンを Zoidium で使用するものです。
