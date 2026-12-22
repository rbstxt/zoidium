# ローカルプラグインを書く

エディターへの簡単な変更にはスクリプトを使います。エフェクトや 3D オブジェクトのように、保存したプロジェクトが必要とするものにはバンドルを使います。

始める前に、[Developer Mode とローカルプラグイン](developer-mode.md) の警告と手順を読んでください。

## スクリプトを書く

スクリプトは 1 つの `.js` ファイルです。Zoidium はスクリプトを async 関数の本体として実行します。そのため、トップレベルで `return` と `await` を使えます。ES モジュール構文（`import` と `export`）は使えません。

次のスクリプトは、現在のフレーム番号をエディターの隅に表示します:

```js title="frame-counter.js"
const label = document.createElement("div");
label.style.cssText = "position:fixed;right:8px;bottom:8px;z-index:9999;color:#fff;font:12px monospace";
document.body.appendChild(label);

let request = requestAnimationFrame(function draw() {
  label.textContent = "Frame " + CM.playback.currentFrame;
  request = requestAnimationFrame(draw);
});

return {
  deactivate() {
    cancelAnimationFrame(request);
    label.remove();
  },
};
```

スクリプトは、`PZ`、`CM`、`THREE`、`ZoidiumPluginApis` などのページのグローバルを使えます。Zoidium は次の値も渡します:

| 名前 | 値 |
| --- | --- |
| `context` | プラグインモジュールのアクティベーションコンテキスト。[プラグイン API](plugin-api.md) を参照してください。 |
| `plugin` | このプラグインの ID、名前、バージョン。 |
| `module`、`exports` | `return` の代わりに使える CommonJS エクスポート。 |

次の関数を持つオブジェクトを返すか、エクスポートします:

| 関数 | Zoidium が呼び出すタイミング |
| --- | --- |
| `activate(context)` | スクリプト本体の終了後。省略できます。 |
| `deactivate()` | スクリプトを無効化、置き換え、または削除したとき。 |

クリーンアップ関数を返すことも、`context.lifecycle.onDispose()` で登録することもできます。クリーンアップがない場合、変更は Zoidium を再読み込みするまで残ります。

スクリプトでエフェクトを追加する場合は、ほかのスクリプトが使っていない `type` を指定してください。2 つのスクリプトが同じ `type` を使うと、一方のエフェクトがもう一方を置き換えることがあります。その場合、Zoidium は両方のスクリプト名を含むメッセージを表示します。

## バンドルを書く

バンドルは、Zoidium に同梱されているプラグインと同じ形式です。マニフェストと、テキストとして格納したソースファイルを 1 つの `.json` ファイルにまとめます。次の例は **Red Tint** というエフェクトを追加します。

1. プラグイン用の空のフォルダーを作ります。
2. マニフェストを保存します:

   ```json title="manifest.json"
   {
     "schemaVersion": 1,
     "id": "red-tint",
     "name": "Red Tint",
     "author": "Your name",
     "version": "1",
     "description": "Tints a layer red.",
     "nativeEffects": [
       { "id": "red-tint-filter", "name": "Red Tint", "source": "./effect.js" }
     ]
   }
   ```

3. エフェクトを保存します:

   ```js title="effect.js"
   ZoidiumPluginApis.defineFilter.call(this, {
     displayName: "Red Tint",
     fragShaderUrl: "/effect.glsl",
     uniforms: {
       uvScale: { type: "v2", value: new THREE.Vector2(1, 1) },
       amount: { type: "f", value: 0.5 },
     },
     properties: {
       amount: {
         dynamic: true,
         name: "Amount",
         type: PZ.property.type.NUMBER,
         value: 50,
         min: 0,
         max: 100,
         step: 1,
         decimals: 0,
       },
     },
     update(frame) {
       if (this.pass) this.pass.uniforms.amount.value = this.properties.amount.get(frame) / 100;
     },
   });
   ```

4. シェーダーを保存します:

   ```glsl title="effect.glsl"
   uniform sampler2D tDiffuse;
   uniform vec2 uvScale;
   uniform float amount;
   varying vec2 vUv;

   void main() {
     vec4 color = texture2D(tDiffuse, vUv * uvScale);
     color.rgb = mix(color.rgb, vec3(color.a, 0.0, 0.0), amount);
     gl_FragColor = color;
   }
   ```

5. ファイルをまとめるビルドスクリプトを保存します:

   ```js title="build.js"
   const fs = require("node:fs");
   const read = (name) => fs.readFileSync(name, "utf8");

   fs.writeFileSync("bundle.json", JSON.stringify({
     schemaVersion: 1,
     manifest: JSON.parse(read("manifest.json")),
     assets: {
       text: {
         "/effect.js": read("effect.js"),
         "/effect.glsl": read("effect.glsl"),
       },
       json: {},
     },
   }));
   ```

6. `node build.js` を実行します。
7. **Developer Mode** で `bundle.json` を読み込みます。
8. エフェクトピッカーから **Red Tint** をレイヤーに追加します。

変更するたびに、`node build.js` をもう一度実行します。次に、プラグインのカードで **Reload from disk** または **Replace file** をクリックします。開いているプロジェクトのエフェクトとマテリアルは、新しいコードに切り替わります。プロジェクトにこのプラグインの 3D オブジェクトがある場合、新しいバージョンは Zoidium の再読み込み後に開始します。

### バンドルの規則

- `id` には小文字の英字、数字、ハイフンを使います。長さは 64 文字以下です。`community-` と `local-script-` で始めることはできません。
- `id` は、Zoidium に同梱されているプラグインと同じにできません。エフェクト ID とマテリアル ID は、使用中の ID と同じにできません。
- マニフェストには、`effects`、`groups`、`nativeEffects`、`objectTypes`、`objectClasses`、`materialTypes`、`modules`、`resources` のうち、少なくとも 1 つの機能が必要です。
- アセットのキーは、マニフェスト内のパスから先頭のドットを除いたものです。マニフェストのパス `./effect.js` のキーは `/effect.js` です。
- Zoidium は、`__proto__`、`constructor`、`prototype` のいずれかのキーを含むバンドルを拒否します。
- `optionalBundle` リソースは、ローカルプラグインでは動作しません。すべてのアセットを 1 つのファイルに入れてください。

プラグイン ID と、エフェクト、マテリアル、オブジェクトの ID は変えないでください。保存したプロジェクトがこれらの ID を参照します。
