import {lazy,Suspense,useEffect,useMemo,useRef,useState} from 'react';
import {ArrowLeft,ArrowRight,ChevronRight,Code2,FileCode2,Folder,GitBranch,RefreshCw,Search,Box,Braces,Home,CornerDownRight,Info} from 'lucide-react';
import PageHeader from '../../ui/PageHeader.jsx';
import {Segmented} from '../../ui/Tabs.jsx';
import {DialogFrame} from '../../ui/ConfirmDialog.jsx';
import {request} from '../../api.js';
import {ArchitectureMap,ArchitectureMindMap} from './ArchitectureMap.jsx';
import {architectureModel} from './architectureModel.js';
import {projectTree} from './projectModel.js';
import './codeProjects.css';
import './architecture.css';

const ProjectGit=lazy(()=>import('./ProjectGit.jsx'));
const kindNames={component:'子系统',file:'源码文件',symbol:'函数 / 方法'};
function Directory({tree,onFile,focusFile}) {
  return [...tree.children.values()].sort((a,b)=>Number(a.file)-Number(b.file)||a.name.localeCompare(b.name)).map(node=>node.file?
    <button key={node.path} className="jiva-tree-file" title={node.path} onClick={()=>onFile(node.path)}><FileCode2 size={14}/>{node.name}</button>:
    <details key={node.path} open={node.path==='src'||Boolean(focusFile?.startsWith(node.path+'/'))}><summary><Folder size={14}/>{node.name}</summary><div><Directory tree={node} onFile={onFile} focusFile={focusFile}/></div></details>);
}

function Source({project,target,full=false}) {
  const [content,setContent]=useState(null),[error,setError]=useState('');
  const ref=useRef(null),line=target.line||1;
  useEffect(()=>{
    let live=true;setContent(null);setError('');
    request(`/api/code-projects/${project.id}/file?${new URLSearchParams({path:target.file})}`).then(v=>{if(live)setContent(v.text);}).catch(e=>{if(live)setError(e.message);});
    return ()=>{live=false;};
  },[project.id,target.file]);
  useEffect(()=>{if(full&&content!==null)ref.current?.querySelector(`[data-line="${line}"]`)?.scrollIntoView({block:'center'});},[content,line,full]);
  const rows=content?.split('\n')||[],start=full?0:Math.max(0,line-4),end=full?rows.length:Math.min(rows.length,line+13);
  return <div className={`jiva-source-panel ${full?'':'atlas-excerpt'}`}>
    {error&&<p role="alert" className="wiki-error">{error}</p>}{content===null&&!error&&<p role="status">正在读取源码…</p>}
    {content!==null&&<pre ref={ref} className="jiva-source">{rows.slice(start,end).map((text,index)=><span key={start+index} data-line={start+index+1} className={start+index+1===line?'is-target':''}><i>{start+index+1}</i><code>{text||' '}</code></span>)}</pre>}
  </div>;
}

function NodeLink({node,onEnter,caption}) {
  const Icon=node.kind==='symbol'?Braces:node.kind==='file'?FileCode2:Box;
  return <button className="atlas-list-link" onClick={()=>onEnter(node.id)}><Icon size={15}/><span><strong>{node.name}</strong><small>{caption||node.file||node.description}</small></span><ChevronRight size={14}/></button>;
}

function RelationEvidence({relation,model,project,onEnter,onFile}) {
  const [limit,setLimit]=useState(8);
  useEffect(()=>setLimit(8),[relation.id]);
  const evidence=relation.evidence||[relation];
  return <div className="atlas-evidence">
    <span className={`atlas-badge ${relation.kind!=='call'?'is-contract':''}`}>{relation.kind==='http'?'HTTP 契约 · 源码核对':relation.kind==='binding'?'服务装配 · 源码核对':'CodeBoarding · 静态调用'}</span>
    <h2>{model.nodes.get(relation.source)?.name}<ArrowRight size={16}/>{model.nodes.get(relation.target)?.name}</h2>
    <p>{relation.kind!=='call'?'根据请求、服务装配和调用位置核对出的连接，未记录运行过程。':`这条关系由 ${evidence.length} 对符号之间的调用汇总。选择一对，可以继续追踪。`}</p>
    {evidence.slice(0,limit).map(edge=><article key={edge.id} className="atlas-evidence-card">
      <div className="atlas-edge-endpoints"><button onClick={()=>onEnter(edge.source)}>{model.nodes.get(edge.source)?.name}</button><ArrowRight size={12}/><button onClick={()=>onEnter(edge.target)}>{model.nodes.get(edge.target)?.name}</button></div>
      {edge.description&&<p>{edge.description}</p>}
      {edge.call_sites.slice(0,3).map((site,index)=><div key={`${site.file}:${site.line}:${index}`}><button className="atlas-location" onClick={()=>onFile(site)}><FileCode2 size={12}/>{site.file.split('/').at(-1)}:{site.line}<span>完整文件 ↗</span></button><Source project={project} target={site}/></div>)}
    </article>)}
    {evidence.length>limit&&<button className="text-button" onClick={()=>setLimit(value=>value+12)}>继续查看其余 {evidence.length-limit} 对关系</button>}
  </div>;
}

function Inspector({model,analysis,project,scope,selected,relation,onEnter,onRelation,onFile,onGit}) {
  const [tab,setTab]=useState('relations'),[query,setQuery]=useState(''),[limit,setLimit]=useState(12);
  const body=useRef(null);
  useEffect(()=>{setQuery('');setLimit(12);setTab('relations');if(body.current)body.current.scrollTop=0;},[scope,selected,relation?.id]);
  const node=model.nodes.get(selected||scope)||model.nodes.get('root');
  const tree=useMemo(()=>projectTree(model.files(node.id).map(path=>({path}))),[model,node.id]);
  const links=model.links(node.id),inside=model.descendants(node.id);
  const parts=(model.children.get(node.id)||[]).filter(n=>`${n.name} ${n.file||''}`.toLowerCase().includes(query.toLowerCase()));
  const linkGroups=[['谁会用到它',links.filter(e=>inside.has(e.target))],['它会走向哪里',links.filter(e=>inside.has(e.source))]];
  return <aside className="atlas-inspector" aria-label="当前上下文">
    <div className="atlas-inspector-tabs"><button aria-pressed={tab==='relations'} onClick={()=>setTab('relations')}>理解与关系</button><button aria-pressed={tab==='directory'} onClick={()=>setTab('directory')}>源码目录</button></div>
    <div ref={body} className="atlas-inspector-body">
      {tab==='directory'?<><p className="atlas-kicker">{node.name} / 源码</p><div className="jiva-directory"><Directory tree={tree} focusFile={node.file} onFile={file=>model.nodes.has(`file:${file}`)?onEnter(`file:${file}`):onFile({file})}/></div></>:relation?<RelationEvidence relation={relation} model={model} project={project} onEnter={onEnter} onFile={onFile}/>:<>
        <p className="atlas-kicker">{node.id==='root'?'项目全貌':kindNames[node.kind]}</p><h2>{node.name}</h2>
        <p className="atlas-description">{node.description||(node.kind==='symbol'?`定义在 ${node.file.split('/').at(-1)} 的第 ${node.line}–${node.endLine} 行。通过下方调用关系查看它接收和传递工作的地方。`:node.file)}</p>
        {node.id!=='root'&&<div className="atlas-context-actions"><button onClick={()=>onEnter(node.id)}>{node.kind==='symbol'?<CornerDownRight size={14}/>:<Box size={14}/>} {node.kind==='symbol'?'以此为中心追踪':'展开内部'}</button><button className="text-button" onClick={()=>onGit(model.files(node.id))}><GitBranch size={14}/>相关变更</button></div>}
        {node.id==='root'&&<div className="atlas-entry-list"><h3>可以从一个问题开始</h3>{analysis.entries.map(entry=><button key={entry.id} onClick={()=>onEnter(entry.node)}><span>{entry.title}</span><ArrowRight size={15}/></button>)}</div>}
        {node.file&&<><div className="atlas-section-heading"><h3>当前位置的源码</h3><button className="text-button" onClick={()=>onFile({file:node.file,line:node.line||1})}>完整文件 ↗</button></div><code className="atlas-filepath">{node.file}</code><Source project={project} target={{file:node.file,line:node.line||1}}/></>}
        {(model.children.get(node.id)||[]).length>0&&<section><div className="atlas-section-heading"><h3>{node.kind==='file'?'文件内的函数 / 方法':'内部组成'}</h3><span>{(model.children.get(node.id)||[]).length}</span></div>{(model.children.get(node.id)||[]).length>12&&<input aria-label="筛选内部组成" placeholder="筛选名称…" value={query} onChange={e=>{setQuery(e.target.value);setLimit(12);}}/>}{parts.length===0&&<p role="status" className="atlas-empty-note">没有匹配项，请修改或清空筛选条件。</p>}{parts.slice(0,limit).map(part=><NodeLink key={part.id} node={part} onEnter={onEnter} caption={part.kind==='component'?part.description:undefined}/>)}{parts.length>limit&&<button className="text-button" onClick={()=>setLimit(n=>n+20)}>再显示 {Math.min(20,parts.length-limit)} 项</button>}</section>}
        {linkGroups.map(([label,edges])=>edges.length>0&&<section key={label}><div className="atlas-section-heading"><h3>{label}</h3><span>{edges.length}</span></div>{edges.slice(0,limit).map(edge=><button className="atlas-relation-link" key={edge.id} onClick={()=>onRelation({...edge,evidence:[edge]})}><span className={edge.kind!=='call'?'atlas-contract-dot':'atlas-call-dot'}/><span><strong>{model.nodes.get(inside.has(edge.source)?edge.target:edge.source)?.name}</strong><small>{edge.kind!=='call'?edge.label:`${edge.call_sites[0]?.file.split('/').at(-1)}:${edge.call_sites[0]?.line}`}</small></span><ChevronRight size={14}/></button>)}{edges.length>limit&&<button className="text-button" onClick={()=>setLimit(n=>n+20)}>继续展开 {edges.length-limit} 条关系</button>}</section>)}
        {!links.length&&node.kind==='symbol'&&<p className="atlas-empty-note">当前静态索引未识别到与其他符号的调用边。动态分发和部分依赖注入可能无法解析。</p>}
      </>}
    </div>
  </aside>;
}

export default function CodeProjects() {
  const [project,setProject]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
  const [history,setHistory]=useState([{scope:'root',selected:null,relation:null}]),[position,setPosition]=useState(0);
  const [mode,setMode]=useState('map'),[source,setSource]=useState(null),[git,setGit]=useState(null),[query,setQuery]=useState(''),[filter,setFilter]=useState(''),[info,setInfo]=useState(false);
  const activeId=useRef(null),generation=useRef(0);
  async function load() {
    const token=++generation.current;setLoading(true);setError('');
    try {
      const value=await request('/api/code-projects/jiva',{method:'POST',body:'{}'});
      if(token!==generation.current){void request(`/api/code-projects/${value.id}`,{method:'DELETE'}).catch(()=>{});return;}
      const old=activeId.current;activeId.current=value.id;setProject(value);setHistory([{scope:'root',selected:null,relation:null}]);setPosition(0);setSource(null);setGit(null);setQuery('');setFilter('');
      if(old)void request(`/api/code-projects/${old}`,{method:'DELETE'}).catch(()=>{});
    }catch(e){if(token===generation.current)setError(e.message);}
    finally{if(token===generation.current)setLoading(false);}
  }
  useEffect(()=>{void load();return()=>{generation.current++;if(activeId.current)void request(`/api/code-projects/${activeId.current}`,{method:'DELETE'}).catch(()=>{});};},[]);
  const analysis=project?.architecture;
  const model=useMemo(()=>analysis?.available?architectureModel(analysis):null,[analysis]);
  const state=history[position],scope=model?.nodes.get(state.scope);
  function navigate(next){setHistory(items=>[...items.slice(0,position+1),next]);setPosition(position+1);setQuery('');setFilter('');}
  function enter(id){if(!model.nodes.has(id))return;const symbol=model.nodes.get(id).kind==='symbol';navigate({scope:id,selected:symbol?id:null,relation:null});if(symbol)setMode('map');}
  function select(id){navigate({...state,selected:id,relation:null});}
  function chooseRelation(relation){navigate({...state,relation});}
  const matches=useMemo(()=>!model||query.trim().length<2?[]:[...model.nodes.values()].filter(n=>`${n.name} ${n.file||''} ${n.description}`.toLowerCase().includes(query.trim().toLowerCase())).slice(0,30),[model,query]);
  const breadcrumb=scope?model.lineage(scope.id):[];
  const trail=history.slice(0,position+1).map((item,index)=>({node:model?.nodes.get(item.scope),index})).filter((item,index,all)=>item.node?.kind==='symbol'&&item.node.id!==all[index-1]?.node?.id).slice(-6);
  return <main id="main-content" className="code-project-page jiva-demo jiva-atlas">
    <PageHeader title="Jiva" subtitle="项目地图 · 从全貌走到一次调用" actions={<><button className="text-button" aria-label="分析说明" onClick={()=>setInfo(true)}><Info size={16}/></button><button className="text-button" aria-label="刷新 Jiva 源码" disabled={loading} onClick={load}><RefreshCw size={15}/></button><button disabled={!project} onClick={()=>setGit({files:[]})}><GitBranch size={15}/>Git 变化</button></>}/>
    {error&&<div role="alert" className="jiva-load-error"><p>{error}</p><button onClick={load}>重新加载</button></div>}
    {!project&&loading&&<div className="jiva-loading" role="status"><Code2 size={26}/><p>正在连接 Jiva 的源码与架构索引…</p></div>}
    {analysis&&!analysis.available&&<div className="jiva-load-error"><h2>分析结果尚未就绪</h2><p>{analysis.reason}</p></div>}
    {model&&<>
      <div className="atlas-toolbar"><div className="atlas-history"><button data-gesture-back={position > 0 || undefined} aria-label="返回上一个探索位置" disabled={position===0} onClick={()=>{setPosition(p=>p-1);setFilter('');}}><ArrowLeft size={16}/></button><button aria-label="前进到下一个探索位置" disabled={position===history.length-1} onClick={()=>{setPosition(p=>p+1);setFilter('');}}><ArrowRight size={16}/></button></div><nav aria-label="架构位置" className="atlas-breadcrumb">{breadcrumb.map((node,index)=><span key={node.id}>{index>0&&<ChevronRight size={12}/>}<button onClick={()=>enter(node.id)} title={node.name}>{index===0&&<Home size={13}/>} {node.name}</button></span>)}</nav><div className="atlas-search"><Search size={15}/><input aria-label="搜索 Jiva 组件、文件或函数" placeholder="搜索组件、文件、函数…" value={query} onChange={e=>setQuery(e.target.value)}/>{query.trim().length>=2&&<div className="atlas-search-results" role="region" aria-label="搜索结果">{matches.length?matches.map(node=><NodeLink key={node.id} node={node} onEnter={enter}/>):<p>没有匹配项；已变更文件的旧符号不会显示。</p>}</div>}</div></div>
      <div className="atlas-workspace"><section className="atlas-canvas"><div className="atlas-canvas-heading"><div><p className="atlas-kicker">{scope.kind==='symbol'?'沿调用探索':scope.id==='root'?'系统架构':'展开内部'}</p><h2>{scope.kind==='symbol'?`${scope.name} 的上下游`:scope.name==='Jiva'?'Jiva 的各部分怎样协作':scope.name}</h2><p>{scope.description||scope.file}</p></div><Segmented label="结构显示方式" value={mode} onChange={setMode} items={[{value:'map',label:scope.kind==='symbol'?'调用图':'架构'},{value:'mind',label:'脑图'}]}/></div>
        {scope.id==='root'&&<div className="atlas-entry-strip">{analysis.entries.map(entry=><button key={entry.id} onClick={()=>enter(entry.node)}>{entry.title}<ArrowRight size={13}/></button>)}</div>}
        {trail.length>1&&scope.kind==='symbol'&&<nav className="atlas-trail" aria-label="探索路径"><span>这次探索</span>{trail.map(({node,index},i)=><span key={index}>{i>0&&<ArrowRight size={11}/>}<button onClick={()=>setPosition(index)} title={node.file}>{node.name}</button></span>)}</nav>}
        {((model.children.get(scope.id)||[]).length>24||scope.kind==='symbol')&&<div className="atlas-scope-filter"><Search size={13}/><input aria-label="筛选当前图中的节点" placeholder="筛选当前层级…" value={filter} onChange={e=>setFilter(e.target.value)}/><small>{scope.kind==='symbol'?'左侧：调用者 · 右侧：被调用者':'图中最多显示 24 项，全部项目保留在右侧列表'}</small></div>}
        {mode==='map'?<ArchitectureMap model={model} scope={scope.id} selected={state.selected} relation={state.relation} onSelect={select} onEnter={enter} onRelation={chooseRelation} filter={filter}/>:<ArchitectureMindMap model={model} scope={scope.id} onEnter={enter}/>}
      </section><Inspector model={model} analysis={analysis} project={project} scope={scope.id} selected={state.selected} relation={state.relation} onEnter={enter} onRelation={chooseRelation} onFile={setSource} onGit={files=>setGit({files})}/></div>
      <footer className="atlas-status"><span><i/>CodeBoarding 静态索引 · {analysis.indexedFiles} 份源码 · {analysis.edges.filter(e=>e.kind==='call').length} 条调用关系</span><span>{analysis.staleFiles.length?`${analysis.staleFiles.length} 份文件已变化，其旧关系已隐藏`:'已索引源码与本次分析一致'}{analysis.unindexedFiles?.length?` · ${analysis.unindexedFiles.length} 份新源码尚未分析`:''}{loading?' · 正在刷新':''}</span></footer>
    </>}
    {source&&<DialogFrame title={source.file.split('/').at(-1)} description={source.file} closeLabel="关闭源码" onClose={()=>setSource(null)} className="jiva-source-dialog" size="wide" bare><Source project={project} target={source} full/></DialogFrame>}
    {git&&<DialogFrame title="Jiva · Git 变化" description={git.files.length?`当前上下文 · ${git.files.length} 份源码`:'整个仓库的提交、分支与差异'} closeLabel="关闭 Git 变化" onClose={()=>setGit(null)} className="jiva-git-dialog" size="wide"><Suspense fallback={<p role="status">正在加载 Git 视图…</p>}><ProjectGit project={project} contextFiles={git.files} onFile={file=>{setGit(null);if(model?.nodes.has(`file:${file}`))enter(`file:${file}`);else setSource({file});}}/></Suspense></DialogFrame>}
    {info&&<DialogFrame title="这张地图的依据" closeLabel="关闭分析说明" onClose={()=>setInfo(false)}><div className="atlas-analysis-info"><p>调用关系和行号由 CodeBoarding 的本地静态分析引擎提取。组件名称和职责说明根据 Jiva 源码整理，未调用其模型生成流程。</p><p>虚线表示人工核对的 HTTP 契约；静态调用也未经过运行记录验证。动态分发、依赖注入和未运行分支可能存在识别缺口。</p><p>刷新会重新读取源码并检查分析文件的摘要，隐藏已变更文件的旧关系。重新分析命令：</p><code>node tools/analyze-jiva-project.mjs</code><p>分析时间：{analysis?.metadata?.generated_at||'暂无'}<br/>引擎版本：{analysis?.metadata?.engine_revision?.slice(0,12)||'暂无'}</p></div></DialogFrame>}
  </main>;
}
