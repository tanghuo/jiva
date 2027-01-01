import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {projectTree,gitEntries} from '../../src/renderer/src/features/codeProjects/projectModel.js';
import {visibleProjectPath} from '../../src/server/assets/codeProjectFiles.js';
import {createHash} from 'node:crypto';
import {loadJivaArchitecture} from '../../src/server/application/codeProjects/architecture.js';
import {architectureModel} from '../../src/renderer/src/features/codeProjects/architectureModel.js';

test('directory filtering retains ancestors; file paths reject hidden, traversal and sensitive files',()=>{
  const tree=projectTree([{path:'src/a.js'},{path:'src/b.js'},{path:'docs/readme.md'}],'a.js');
  assert.deepEqual([...tree.children.keys()],['src']);assert.deepEqual([...tree.children.get('src').children.keys()],['a.js']);
  for(const name of ['../x.js','src/../../x.js','.env','src/.git/config.js','credentials.json','src/secret.key','src\\a.js'])assert.equal(visibleProjectPath(name),false,name);
  assert.equal(visibleProjectPath('src/worker.js'),true);
});
test('Git library input preserves merge parents and real branch names',()=>{
  const git={branch:'main',refs:[{name:'feature',hash:'b'},{name:'main',hash:'m'}],commits:[{hash:'m',parents:['a','b'],author:'Test',date:'2026-11-02',message:'merge'},{hash:'b',parents:['r'],author:'Test',date:'2026-11-01',message:'feature'},{hash:'a',parents:['r'],author:'Test',date:'2026-11-01',message:'main'},{hash:'r',parents:[],author:'Test',date:'2026-10-31',message:'root'}]};
  const entries=gitEntries(git);assert.deepEqual(entries[0].parents,['a','b']);assert.equal(entries[0].branch,'main');assert.equal(entries[0].author.name,'Test');
});
test('architecture hides stale symbols and every edge whose source evidence changed',async()=>{
  const texts=new Map([['src/server/server.js','function start() {}'],['src/server/application/elementService.js','function create() {}'],['src/server/http/routes.js','changed']]);
  const hashes=Object.fromEntries([...texts].map(([file,text])=>[file,createHash('sha256').update(text).digest('hex')]));
  hashes['src/server/http/routes.js']='old';
  const analysis={metadata:{engine:'test'},files:hashes,methods_index:{a:{file_path:'src/server/server.js',qualified_name:'start',callable:true,start_line:1,end_line:1},b:{file_path:'src/server/application/elementService.js',qualified_name:'create',callable:true,start_line:1,end_line:1},c:{file_path:'src/server/http/routes.js',qualified_name:'route',callable:true,start_line:1,end_line:1}},edges:[{source:'a',target:'b',kind:'call',call_sites:[{file:'src/server/server.js',line:1}]},{source:'b',target:'a',kind:'call',call_sites:[{file:'src/server/http/routes.js',line:1}]}]};
  const result=await loadJivaArchitecture(texts,{analysis});
  assert.deepEqual(result.staleFiles,['src/server/http/routes.js']);
  assert.equal(result.nodes.some(n=>n.id==='c'),false);
  assert.equal(result.edges.length,1);
  const model=architectureModel(result),graph=model.graph('root');
  assert.equal(graph.edges.find(e=>e.source==='http'&&e.target==='application').evidence.length,1);
  assert.deepEqual(model.graph('a').right,['b']);
  assert.equal(model.graph('b').left[0],'a');
  assert.deepEqual(model.files('application'),['src/server/application/elementService.js']);
  assert.equal(model.lineage('b').at(-1).name,'create');
});

test('real CodeBoarding data has navigable source-backed calls and a verified text creation chain',async()=>{
  const analysis=JSON.parse(await readFile(new URL('../../src/server/application/codeProjects/reference/jiva-static.json',import.meta.url),'utf8'));
  const texts=new Map();
  const files=['src/renderer/src/AddContentDialog.jsx','src/server/http/elementRoutes.js','src/server/application/elementService.js','src/server/data/elementRepository.js','src/server/server.js','src/server/http/routes.js','src/shared/domain/elements.js'];
  for(const file of files)texts.set(file,await readFile(new URL('../../'+file,import.meta.url),'utf8'));
  const result=await loadJivaArchitecture(texts,{analysis}),model=architectureModel(result);
  const get=(file,name)=>result.nodes.find(n=>n.file===file&&n.name===name);
  const submit=get(files[0],'submit'),route=get(files[1],'handleElementRoute'),create=get(files[2],'create'),createText=get(files[3],'createText'),insert=get(files[3],'insert');
  for(const [from,to,kind] of [[submit,route,'http'],[route,create,'binding'],[create,createText,'binding'],[createText,insert,'call']]){
    const edge=result.edges.find(e=>e.source===from.id&&e.target===to.id&&e.kind===kind);assert.ok(edge,from.name+' -> '+to.name);
    assert.ok(model.graph(from.id).edges.some(e=>e.id===edge.id));
    for(const site of edge.call_sites)assert.ok(texts.get(site.file).split('\n')[site.line-1]?.trim(),site.file+':'+site.line);
  }
  assert.match(result.metadata.engine,/CodeBoarding/);
  assert.equal(result.metadata.runtime_observed,false);
});

test('line-ending conversion preserves source evidence but editing the source invalidates it', async () => {
  const file = 'src/server/server.js';
  const source = 'export function run() {\n  return true;\n}\n';
  const analysis = {
    files: { [file]: createHash('sha256').update(source).digest('hex') },
    methods_index: { fn: { file_path: file, qualified_name: 'run', callable: true, start_line: 1, end_line: 3 } },
    metadata: { engine: 'test' }, edges: [],
  };
  const load = text => loadJivaArchitecture(new Map([[file, text]]), { analysis });
  const same = await load(source.replaceAll('\n', '\r\n'));
  assert.deepEqual(same.staleFiles, []);
  assert.ok(same.nodes.some(node => node.name === 'run'));
  const changed = await load(source.replace('true', 'false'));
  assert.deepEqual(changed.staleFiles, [file]);
  assert.ok(!changed.nodes.some(node => node.name === 'run'));
});

test('static calls recover shorthand properties only from unique, current same-file line evidence', async () => {
  const file = 'src/server/data/example.js';
  const source = 'function save() {\n  insert();\n}\nfunction insert() {}\nexport const methods = {save};';
  const symbol = (qualified_name, start_line, end_line, type = 'FUNCTION') => ({
    file_path: file, qualified_name, start_line, end_line, type, callable: type === 'FUNCTION',
  });
  const sites = [{ file, line: 2, column: 3 }];
  const edge = { source: 'property', target: 'insert', kind: 'call', call_sites: sites };
  const analysis = {
    files: { [file]: createHash('sha256').update(source).digest('hex') },
    methods_index: {
      save: symbol('example.save', 1, 3), insert: symbol('example.insert', 4, 4),
      property: symbol('example.methods.save', 5, 5, 'PROPERTY'),
    },
    edges: [edge, { ...edge, call_sites: [...sites, { file, line: 5 }] }, { ...edge, call_sites: [] }],
  };
  const load = text => loadJivaArchitecture(new Map([[file, text]]), { analysis });
  const graph = await load(source);
  assert.deepEqual(graph.edges.map(e => [e.source, e.target, e.call_sites]), [['save', 'insert', sites]]);
  assert.equal(graph.nodes.some(node => node.id === 'property'), false);
  assert.equal((await load(source + ' ')).edges.length, 0);
  analysis.methods_index.alternative = symbol('example.other.save', 2, 2);
  assert.equal((await load(source)).edges.length, 0);
});
