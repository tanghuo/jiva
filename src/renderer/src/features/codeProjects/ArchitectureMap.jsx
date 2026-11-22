import {useEffect,useMemo,useRef} from 'react';
import {ReactFlow,Handle,Position,MarkerType,Controls,Background} from '@xyflow/react';
import {Box,FileCode2,Braces,ChevronRight} from 'lucide-react';
import MindElixir from 'mind-elixir';
import '@xyflow/react/dist/style.css';
import 'mind-elixir/style.css';
import {useProjectTheme} from './useProjectTheme.js';

const icons={component:Box,file:FileCode2,symbol:Braces};
function NodeContent({data}) {
  const Icon=icons[data.node.kind];
  return <>
    <button className="atlas-node-select" onClick={()=>data.onSelect(data.node.id)} aria-label={`查看 ${data.node.name}`}>
      <span className="atlas-node-kind"><Icon size={14}/>{data.node.kind==='component'?'子系统':data.node.kind==='file'?'源码文件':'函数 / 方法'}</span>
      <strong title={data.node.name}>{data.node.name}</strong>
      <small>{data.node.kind==='symbol'?`${data.node.file.split('/').at(-1)} : ${data.node.line}`:data.caption}</small>
    </button>
    <button className="atlas-node-open" onClick={()=>data.onEnter(data.node.id)} aria-label={`${data.node.kind==='symbol'?'追踪':'展开'} ${data.node.name}`}>{data.node.kind==='symbol'?'追踪调用':'展开内部'}<ChevronRight size={13}/></button>
  </>;
}
function ExplorerNode({data}) {
  return <div className={`atlas-node is-${data.node.kind} ${data.selected?'is-selected':''} ${data.dim?'is-dim':''}`}><NodeContent data={data}/><Handle type="target" position={Position.Left}/><Handle type="source" position={Position.Right}/></div>;
}
const nodeTypes={explorer:ExplorerNode};
export function ArchitectureMap({model,scope,selected,relation,onSelect,onEnter,onRelation,filter}) {
  const graph=useMemo(()=>model.graph(scope,filter),[model,scope,filter]);
  const visibleSelection=graph.nodes.some(n=>n.id===selected)?selected:null;
  const connected=new Set(graph.edges.filter(e=>e.source===visibleSelection||e.target===visibleSelection).flatMap(e=>[e.source,e.target]));
  const nodes=graph.nodes.map((node,index)=>{
    let position;
    if(graph.left){
      const left=graph.left.indexOf(node.id),right=graph.right.indexOf(node.id);
      position=node.id===scope?{x:310,y:Math.max(graph.left.length,graph.right.length)*60-55}:left>=0?{x:0,y:left*126}:{x:620,y:right*126};
    }else {const columns=graph.nodes.length<=8?2:3;position={x:(index%columns)*340,y:Math.floor(index/columns)*220};}
    const parts=model.children.get(node.id)||[];
    return {id:node.id,type:'explorer',position,data:{node,selected:node.id===selected,dim:!!visibleSelection&&node.id!==visibleSelection&&!connected.has(node.id),onSelect,onEnter,caption:node.kind==='component'?`${parts.length} 个内部部分 · ${model.files(node.id).length} 份源码`:`${parts.length} 个函数 / 方法`}};
  });
  const edges=graph.edges.map(edge=>({...edge,label:edge.kind!=='call'?edge.label:`${edge.count} 处调用`,type:'smoothstep',markerEnd:{type:MarkerType.ArrowClosed},interactionWidth:26,
    style:{stroke:edge.kind!=='call'?'var(--atlas-contract)':'var(--accent)',strokeWidth:relation?.id===edge.id?3:1.3,strokeDasharray:edge.kind!=='call'?'6 4':undefined,opacity:(visibleSelection&&edge.source!==visibleSelection&&edge.target!==visibleSelection) ? 0.1 : 0.65},
    labelStyle:{fontSize:11,fill:'var(--muted)'},labelBgStyle:{fill:'var(--panel)'},labelBgPadding:[5,4]}));
  return <div className="atlas-map" aria-label="Jiva 可展开架构图">
    <ReactFlow key={`${scope}:${filter}`} nodes={nodes} edges={edges} nodeTypes={nodeTypes} onEdgeClick={(_,edge)=>onRelation(graph.edges.find(e=>e.id===edge.id))} nodesDraggable={false} nodesConnectable={false} fitView fitViewOptions={{padding:.2,minZoom:.75,maxZoom:1}} minZoom={.2} maxZoom={1.5}><Background gap={22} size={1} color="var(--line)"/><Controls showInteractive={false}/></ReactFlow>
    <div className="atlas-mobile-nodes">{nodes.map(({data})=><div className={`atlas-node ${data.selected?'is-selected':''}`} key={data.node.id}><NodeContent data={data}/></div>)}</div>
    <div className="atlas-map-legend"><span><i/>静态调用</span><span><i className="is-contract"/>源码核对的跨层关系</span><small>{graph.total>graph.nodes.length?`显示 ${graph.nodes.length} / ${graph.total}，可用搜索定位其余项`:'拖动画布浏览 · 点节点看关系，展开后继续探索'}</small></div>
  </div>;
}

export function ArchitectureMindMap({model,scope,onEnter}) {
  const ref=useRef(null),latest=useRef(onEnter),theme=useProjectTheme();latest.current=onEnter;
  useEffect(()=>{
    function branch(id,depth=0){const node=model.nodes.get(id);return {id,topic:node.name,expanded:depth<1,children:depth<2?(model.children.get(id)||[]).slice(0,30).map(n=>branch(n.id,depth+1)):[]};}
    const mind=new MindElixir({el:ref.current,direction:MindElixir.RIGHT,editable:false,contextMenu:false,toolBar:false,keypress:false,theme:theme==='dark'?MindElixir.DARK_THEME:MindElixir.THEME});
    mind.init({nodeData:{...branch(scope),root:true},linkData:{}});
    const resize=new ResizeObserver(()=>mind.scaleFit());resize.observe(ref.current);
    mind.bus.addListener('selectNodes',nodes=>{const id=nodes[0]?.id;if(id&&id!==scope)latest.current(id);});
    const frame=requestAnimationFrame(()=>mind.scaleFit());
    return ()=>{cancelAnimationFrame(frame);resize.disconnect();mind.destroy();};
  },[model,scope,theme]);
  return <div ref={ref} className="atlas-mind" aria-label="Jiva 分层脑图"/>;
}
