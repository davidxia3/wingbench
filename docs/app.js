/* WingBench project page. All scientific values come from the public release. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = (tag, attrs = {}, text = '') => {
    const node = document.createElementNS(svgNS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    if (text) node.textContent = text;
    return node;
  };

  function createExplorer(selector, config) {
    const root = $(selector);
    const find = role => root.querySelector(`[data-role="${role}"]`);
    const all = selector => [...root.querySelectorAll(selector)];
    const {methods, checkpoints, ticks} = config;
    const state = {task:'nominal', metric:'quality', index:3, data:null};

    function render() {
      if (!state.data) return;
      const data = state.data[state.task];
      const query = checkpoints[state.index];
      const reliability = state.metric === 'reliability';
      const queryText = `${query} CFD ${query === 1 ? 'query' : 'queries'}`;
      find('query-output').textContent = queryText;
      find('query-budget').setAttribute('aria-valuetext', queryText);
      find('checkpoint').textContent = query;
      find('metric-label').textContent = reliability ? 'Valid recommendations (%)' : 'Mean lift-to-drag ratio';
      find('chart-title').textContent = `${config.label} recommendation ${state.metric}, ${state.task} load`;
      const chart = find('chart');
      [...chart.children].filter(n => !['title','desc'].includes(n.tagName)).forEach(n => n.remove());
      const compact = window.matchMedia('(max-width:480px)').matches;
      const W=compact?400:620, H=compact?280:310, L=46, R=22, T=23, B=35;
      chart.setAttribute('viewBox', `0 0 ${W} ${H}`);
      const qualityValues = methods.flatMap(m => data[m.key].map(p => p.quality)).filter(Number.isFinite);
      const lo = reliability ? 0 : qualityValues.length ? Math.floor(Math.min(...qualityValues)-.65) : 0;
      const hi = reliability ? 100 : qualityValues.length ? Math.ceil(Math.max(...qualityValues)+.65) : 1;
      const px = x => L+(W-L-R)*x/checkpoints[checkpoints.length-1];
      const py = y => H-B-(H-B-T)*(y-lo)/(hi-lo);
      const value = p => reliability ? p.valid/p.runs*100 : p.quality;
      for (let i=0; i<=4; i++) {
        const y=lo+(hi-lo)*i/4;
        chart.append(svg('line',{x1:L,x2:W-R,y1:py(y),y2:py(y),stroke:'#dfe4e8','stroke-width':1}));
        chart.append(svg('text',{x:L-12,y:py(y)+4,'text-anchor':'end'},reliability?`${Math.round(y)}`:y.toFixed(hi-lo>10?0:1)));
      }
      ticks.forEach(x => chart.append(svg('text',{x:px(x),y:H-9,'text-anchor':'middle'},String(x))));
      chart.append(svg('line',{x1:px(query),x2:px(query),y1:T-6,y2:H-B+3,stroke:'#97a5b0','stroke-dasharray':'3 5'}));
      for (const method of methods) {
        let path='', active=false;
        for (const point of data[method.key]) {
          const y=value(point);
          if (y===null) {active=false;continue;}
          path+=`${active?'L':'M'}${px(point.query).toFixed(2)},${py(y).toFixed(2)} `;
          active=true;
        }
        chart.append(svg('path',{d:path,fill:'none',stroke:method.color,'stroke-width':2.3,'stroke-linejoin':'round','stroke-linecap':'round','stroke-dasharray':method.dash}));
        for (const point of data[method.key]) {
          const y=value(point);
          if (y===null) continue;
          const selected=point.query===query;
          const mark=svg('circle',{cx:px(point.query),cy:py(y),r:selected?5:2.7,fill:selected?method.color:'#fff',stroke:method.color,'stroke-width':selected?2:1.6});
          mark.append(svg('title',{},`${method.name}: query ${point.query}, ${point.valid}/${point.runs} valid, mean L/D ${point.quality===null?'undefined':point.quality.toFixed(2)}`));
          chart.append(mark);
        }
      }
      const summaries=find('summaries');
      summaries.replaceChildren();
      const current=methods.map(method => ({...method,...data[method.key].find(p => p.query===query)}));
      for (const method of current) {
        const row=document.createElement('div');
        row.className='method-summary';
        row.innerHTML=`<p class="method-summary-title"><svg class="series-swatch" viewBox="0 0 28 10" aria-hidden="true"><path d="M1 5h26" stroke="${method.color}" stroke-width="2.4" stroke-dasharray="${method.dash}"/></svg>${method.name}</p><div class="summary-numbers"><span class="summary-quality">${method.quality===null?'—':method.quality.toFixed(2)}<small>L/D</small></span><span class="summary-valid">${method.valid}/${method.runs} valid</span></div>`;
        summaries.append(row);
      }
      const scored=current.filter(m => m.quality!==null);
      if (scored.length) {
        const max=Math.max(...scored.map(m => m.quality));
        const best=scored.filter(m => m.quality===max);
        find('insight').textContent=best.length===1
          ? `At ${query} ${query===1?'query':'queries'}, ${best[0].name} has the highest mean L/D (${max.toFixed(2)}), among its ${best[0].valid} valid recommendations out of 10. Compare validity alongside quality: each mean uses only that method’s successful runs.`
          : `At ${query} ${query===1?'query':'queries'}, ${best.map(m=>m.name).join(' and ')} share the highest reported mean L/D (${max.toFixed(2)}). Each mean uses only that method’s valid recommendations.`;
      } else {
        find('insight').textContent='No method returned a valid recommendation at this checkpoint, so mean L/D is undefined.';
      }
      find('table-caption').textContent=`${state.task[0].toUpperCase()+state.task.slice(1)} load · ten runs per method`;
      const body=find('table-body');body.replaceChildren();
      for (const q of checkpoints) for (const method of methods) {
        const point=data[method.key].find(p=>p.query===q), row=document.createElement('tr');
        for (const text of [q,method.name,`${point.valid}/${point.runs}`,point.quality===null?'Undefined (no valid recommendations)':point.quality.toFixed(2)]) {
          const cell=document.createElement('td');cell.textContent=text;row.append(cell);
        }
        body.append(row);
      }
    }
    all('[data-task]').forEach(button=>button.addEventListener('click',()=>{
      state.task=button.dataset.task;
      all('[data-task]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
      render();
    }));
    all('[data-metric]').forEach(button=>button.addEventListener('click',()=>{
      state.metric=button.dataset.metric;
      all('[data-metric]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
      render();
    }));
    find('query-budget').addEventListener('input',event=>{state.index=Number(event.target.value);render();});
    let resizeTimer;
    window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(render,100);});
    fetch(config.file).then(response=>{if(!response.ok)throw new Error('Results unavailable');return response.json();}).then(data=>{state.data=data;render();}).catch(()=>{
      find('insight').textContent='The interactive data could not load. Download the result table below to view the recorded values.';
      find('query-budget').disabled=true;
    });
  }

  createExplorer('#results', {
    label:'Baseline', file:'./assets/results.json', checkpoints:[0,1,2,4,8,16,32], ticks:[0,4,8,16,32],
    methods:[
      {key:'CMA-ES no feedback',name:'CMA-ES · fixed archive',color:'#81909c',dash:'6 5'},
      {key:'CMA-ES selection only',name:'CMA-ES · archive reordering',color:'#b37440',dash:'2 4'},
      {key:'CMA-ES feedback-guided',name:'CMA-ES · feedback-guided',color:'#2877a0',dash:''},
      {key:'DE feedback-guided',name:'Differential evolution',color:'#238b80',dash:'10 4'},
      {key:'SMAC3',name:'SMAC3',color:'#8d70a0',dash:'9 3 2 3'}
    ]
  });
  createExplorer('#agent-results', {
    label:'Agent', file:'./assets/agent-results.json', checkpoints:[0,1,2,4], ticks:[0,1,2,4],
    methods:[
      {key:'Open-ended research',name:'Open-ended research',color:'#2877a0',dash:''},
      {key:'Reflection',name:'Explicit reflection',color:'#b37440',dash:'6 5'},
      {key:'Planning',name:'Contingent planning',color:'#238b80',dash:'2 4'}
    ]
  });

  $('#copy-citation').addEventListener('click',async()=>{
    const text=$('#bibtex').textContent;
    try {
      if(navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else {
        const field=document.createElement('textarea');field.value=text;field.style.position='fixed';field.style.opacity='0';document.body.append(field);field.select();
        const copied=document.execCommand('copy');field.remove();if(!copied)throw new Error('Copy unavailable');
      }
      $('#copy-citation span').textContent='Copied';$('#copy-status').textContent='BibTeX citation copied to clipboard.';
      setTimeout(()=>{$('#copy-citation span').textContent='Copy BibTeX';},2200);
    } catch {
      $('#copy-status').textContent='Clipboard unavailable. Select the citation text to copy it.';
      $('#copy-citation span').textContent='Select text to copy';
    }
  });

  if('IntersectionObserver' in window&&!motionPreference.matches){
    const reveal=new IntersectionObserver(entries=>entries.forEach(entry=>{
      if(entry.isIntersecting){entry.target.classList.add('is-visible');reveal.unobserve(entry.target);}
    }),{threshold:.06,rootMargin:'0px 0px -24px 0px'});
    $$('#background > *, #overview > *, .protocol-top, .protocol-flow, .results-heading, .results-explorer, .agents-intro, .agent-methods, .agent-takeaway, .resources-intro, .resource-links, .try-benchmark').forEach((element,index)=>{
      element.classList.add('reveal-pending');element.style.setProperty('--reveal-delay',`${index%3*55}ms`);reveal.observe(element);
    });
  }
  let scrollQueued=false;
  function updateReading(){
    const end=document.documentElement.scrollHeight-window.innerHeight;
    document.documentElement.style.setProperty('--read-progress',end>0?Math.min(1,Math.max(0,window.scrollY/end)):0);
    scrollQueued=false;
  }
  window.addEventListener('scroll',()=>{if(!scrollQueued){scrollQueued=true;requestAnimationFrame(updateReading);}},{passive:true});
  window.addEventListener('resize',updateReading);updateReading();
})();
