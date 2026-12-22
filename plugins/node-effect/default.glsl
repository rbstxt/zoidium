
precision highp float;
precision highp int;
uniform sampler2D tDiffuse;
uniform vec2 uvScale;
uniform vec2 resolution;
varying vec2 vUv;
vec4 ne_sample(vec2 uv) {
 vec4 p=texture2D(tDiffuse,uv*uvScale);
 return vec4(p.a>0.000001?p.rgb/p.a:vec3(0.0),p.a);
}


void main(){
 vec4 n0=ne_sample(vUv);
 vec4 n1=vec4(vec3((n0).a),1.0);
 float ne_alpha=clamp((n1).x,0.0,1.0);
 gl_FragColor=vec4((n0).rgb*ne_alpha,ne_alpha);
}
// @zoidium-node-effect {"version":1,"nodes":[{"id":"input","type":"layer","x":0,"y":0,"params":{}},{"id":"output","type":"output","x":320,"y":0,"params":{"alpha":1}}],"links":[{"id":"l0","from":{"node":"input","port":"color"},"to":{"node":"output","port":"color"}},{"id":"l1","from":{"node":"input","port":"alpha"},"to":{"node":"output","port":"alpha"}}]}
