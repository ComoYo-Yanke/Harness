import { build } from 'esbuild'
import { copyFile } from 'node:fs/promises'

await build({entryPoints:['web/main.jsx'],outdir:'dist',bundle:true,minify:true,
  jsx:'automatic',target:'es2022',define:{'process.env.NODE_ENV':'"production"'}})
for (const name of ['index.html','whale.png','mark.svg']) await copyFile('web/'+name,'dist/'+name)
await copyFile('plugins/review.json','dist/review.json')
