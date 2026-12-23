import { config } from './config.js';
const art={};
for(const name of ['background_tokaido','background_nakasendo','background_checkpoint','answer_gates_3variants','traveler_running_4frames']) {
  const img=new Image(); img.src=new URL('../assets/kaido/'+name+'.webp',import.meta.url); art[name]=img;
}
const ready=img=>img.complete&&img.naturalWidth>0;

const palette = {
  crops: ['#a9dfd6','#f6eab9','#719a56','#a6b761','#d5ca70','farm'],
  vegetables: ['#b5dfd7','#f5edbf','#51896e','#7ca85a','#a3c16f','glass'],
  fruits: ['#f8cbab','#fff0cf','#668d68','#92ab6b','#c5c785','orchard'],
  livestock: ['#b8deec','#fff1d3','#649076','#a8c77b','#c4d98e','barn'],
  fisheries: ['#aad7e4','#f6f2ca','#6b9fa0','#6dbccc','#8cd1d3','boat'],
  industry: ['#bfd5d7','#f9e5bd','#798c8b','#81938a','#a6a99a','factory'],
  prefectures: ['#a5d4e5','#ecedcf','#6e9291','#90ae87','#b6c6a0','town'],
  mountains: ['#9ac4da','#e5efde','#5d829a','#678e6c','#98b28a','pine'],
  rivers_lakes: ['#afdbdf','#eaefc8','#5d8f85','#85b57d','#a0c8a7','lake'],
  climate: ['#a3c9e6','#f6efdd','#708ca8','#b6cfce','#dce9e7','snow']
};
const limit = (value, min, max) => Math.max(min, Math.min(max, value));
const mix = (a, b, t) => a + (b - a) * t;

function poly(ctx, color, points) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function box(ctx, x, y, width, height, color, radius = 0) {
  ctx.fillStyle = color;
  if (!radius) { ctx.fillRect(x, y, width, height); return; }
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, Math.min(radius, width / 2, height / 2));
  ctx.fill();
}

function ellipse(ctx, x, y, width, height, color) {
  ctx.beginPath();
  ctx.ellipse(x, y, width, height, 0, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function scenery(ctx, kind, s, seed) {
  if (kind === 'boat') {
    poly(ctx,'#34576a',[[-s,0],[s,0],[s*.72,s*.32],[-s*.65,s*.32]]);
    box(ctx,-s*.4,-s*.43,s*.85,s*.45,'#fff3d6',1);
    box(ctx,s*.28,-s*.85,s*.1,s*.6,'#3b5967');
    box(ctx,s*.38,-s*.82,s*.4,s*.23,'#f68d62');
  } else if (['barn','farm','glass','factory','town'].includes(kind)) {
    const glass = kind === 'glass';
    const high = kind === 'town' ? 1.35 : .84;
    const color = { barn:'#d8785f', farm:'#ead1a3', glass:'#d9f3d8', factory:'#879c99', town:'#eed8b6' }[kind];
    box(ctx,-s*.91,-s*high,s*1.82,s*high,color,glass ? s*.35 : 0);
    if (kind === 'factory') {
      box(ctx,s*.3,-s*1.65,s*.25,s*1.35,'#697d80');
      box(ctx,s*.3,-s*1.54,s*.25,s*.18,'#f4c29a');
      ellipse(ctx,s*.50,-s*1.74,s*.24,s*.10,'#e6e8db');
    } else if (!glass) {
      poly(ctx,'#36574f',[[-s,-s*high],[0,-s*(high+.48)],[s,-s*high]]);
    }
    for (let j = -1; j <= 1; j++) box(ctx,j*s*.48-s*.1,-s*high*.72,s*.22,s*.29,glass?'#91b5a2':'#49675e');
    if (kind === 'barn' && seed % 2) {
      box(ctx,-s*.4,-s*.29,s*.8,s*.57,'#f6e6ca',s*.16);
      box(ctx,-s*.16,-s*.35,s*.28,s*.29,'#76564c',s*.09);
      box(ctx,-s*.31,s*.15,s*.11,s*.22,'#514b42');
      box(ctx,s*.21,s*.15,s*.11,s*.22,'#514b42');
      box(ctx,s*.25,-s*.38,s*.37,s*.3,'#f5ecd8',s*.08);
    }
  } else {
    box(ctx,-s*.11,-s*.75,s*.22,s*.8,'#604d39');
    if (kind === 'pine' || kind === 'snow') {
      for (let j = 0; j < 3; j++) {
        const y = -s*.5-j*s*.33;
        poly(ctx, j===0?'#305e52':kind==='snow'?'#e6ede5':'#4e8467',[[-s*(.7-j*.1),y],[0,y-s*.88],[s*(.7-j*.1),y]]);
      }
    } else {
      ellipse(ctx,0,-s*.95,s*.73,s*.71,'#42735a');
      ellipse(ctx,-s*.2,-s*1.11,s*.48,s*.47,'#6d9a66');
      if (kind === 'orchard') for (const [x,y] of [[-.25,-1.2],[.34,-.98],[-.02,-.72]]) ellipse(ctx,x*s,y*s,s*.11,s*.11,'#f6ae70');
    }
  }
}

function limb(ctx, points, thick, color) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.lineCap = 'round';
  ctx.strokeStyle = color;
  ctx.lineWidth = thick;
  ctx.stroke();
}

function runner(ctx, x, y, s, time, mood, finishAge) {
  const phase = time * .014;
  const stride = Math.sin(phase);
  const bounce = Math.abs(Math.cos(phase)) * 3;
  const celebration = mood === 'correct' || mood === 'win';
  const surprise = mood === 'wrong';
  const stopped = mood === 'lose';
  const jump = mood === 'win' ? Math.abs(Math.sin(finishAge/145))*14 : 0;
  ellipse(ctx,x,y+2,s*22,s*5,'#15262566');
  ctx.save();
  ctx.translate(x,y - (bounce+jump)*s);
  ctx.scale(s,s);
  if (surprise) ctx.rotate(Math.sin(time*.045)*.08);
  if (stopped) ctx.rotate(-Math.min(.22,finishAge/1550));
  for (const side of [-1,1]) {
    const motion = stopped ? 0 : stride*side;
    limb(ctx,[[side*7,-22],[side*8 + motion*3,-11+motion*4],[side*9,-2+motion*6]],8,'#21383d');
    limb(ctx,[[side*9,-2+motion*6],[side*9+2,-3+motion*6]],6,'#f8edc8');
    const hand = celebration ? -66 : surprise ? -43 : -25+motion*8;
    limb(ctx,[[side*13,-45],[side*19,-36],[side*(celebration?23:22),hand]],7,'#ed9c6c');
    ellipse(ctx,side*(celebration?23:22),hand,4,4,'#ffc69b');
  }
  poly(ctx,'#ed9f36',[[-17,-48],[-11,-52],[11,-52],[17,-48],[12,-21],[-12,-21]]);
  box(ctx,-13,-46,26,25,'#d9f66f',6);
  box(ctx,-10,-42,20,17,'#a5cf52',5);
  poly(ctx,'#eff8a3',[[-7,-37],[7,-37],[2,-30],[-2,-30]]);
  ellipse(ctx,0,-55,11,12,'#ad694c');
  ellipse(ctx,0,-60,14,11,'#183535');
  poly(ctx,'#fbcc65',[[-15,-61],[-10,-71],[6,-71],[14,-65],[15,-58],[-15,-56]]);
  box(ctx,-15,-61,28,5,'#e99a44',2);
  box(ctx,-8,-64,13,4,'#ffdf81',2);
  ctx.restore();
}

function fitLabel(ctx, label, width, base) {
  const chars = Array.from(label);
  if (chars.length <= 4) {
    for (let font = base; font >= 12; font--) {
      ctx.font = '900 ' + font + 'px "Hiragino Sans","Yu Gothic UI",Meiryo,sans-serif';
      if (ctx.measureText(label).width <= width) return { rows:[label],font };
    }
  }
  for (let font = base; font >= 9; font--) {
    ctx.font = '900 ' + font + 'px "Hiragino Sans","Yu Gothic UI",Meiryo,sans-serif';
    const rows = [''];
    for (const char of chars) {
      if (rows.at(-1) && ctx.measureText(rows.at(-1) + char).width > width) rows.push('');
      rows[rows.length - 1] += char;
    }
    if (rows.length <= 3 || font === 9) return { rows, font };
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.lane = null;
    this.hitAreas = [];
    this.previousTime = 0;
  }

  resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const dpi = Math.min(2, globalThis.devicePixelRatio || 1);
    if (!w || !h) return false;
    if (this.canvas.width !== Math.round(w*dpi) || this.canvas.height !== Math.round(h*dpi)) {
      this.canvas.width = Math.round(w*dpi);
      this.canvas.height = Math.round(h*dpi);
    }
    this.ctx.setTransform(dpi,0,0,dpi,0,0);
    this.w = w;
    this.h = h;
    return true;
  }

  geometry(depth,range=config.drawDistance) {
    const t = limit(1 - depth / range,0,1.3);
    const p = t ** 1.18;
    return { y: mix(this.horizon,this.h*.9,p), width: this.w*mix(.14,.94,p), p };
  }

  pick(x,y,lanes) {
    const hit = this.hitAreas.find(rect => x >= rect.x && x <= rect.x+rect.w && y >= rect.y && y <= rect.y+rect.h);
    if (hit) return hit.lane;
    const p = limit((y-this.horizon)/(this.h*.9-this.horizon),0,1);
    const width = Math.max(this.w*.55,this.w*mix(.14,.94,p));
    return limit(Math.floor((x-this.w/2+width/2)/width*lanes),0,lanes-1);
  }

  gate(depth, lanes, options, state, ghost = false) {
    const {ctx,w,h} = this;
    const {y,width,p} = this.geometry(depth,this.gateRange);
    const laneWidth = (ghost ? width : Math.max(width,w*.72))/lanes;
    const halfHeight = limit(h*.087*mix(.65,1.18,p),19,61);
    const labelWidth = laneWidth*.91;
    const fontSize = Math.round(limit(Math.min(laneWidth*.29,h*.052),12,21));
    const labelHeight = Math.max(38, fontSize*3.07);
    const top = y-halfHeight;
    const labelY = Math.max(Math.min(h*.52, Math.max(109,h*.29)),top-labelHeight*.28);
    const labels = [];
    ctx.globalAlpha = ghost ? .42 : 1;
    for (let lane=0;lane<lanes;lane++) {
      const worldX = w/2 + (lane+.5-lanes/2)*width/lanes;
      const edge = width/lanes*.47;
      box(ctx,worldX-edge,top,edge*2,4,'#d3eea7',2);
      box(ctx,worldX-edge,top,Math.max(2,edge*.1),halfHeight,'#d3eea7',2);
      box(ctx,worldX+edge-Math.max(2,edge*.1),top,Math.max(2,edge*.1),halfHeight,'#d3eea7',2);
      if (options) {
        const x = w/2 + (lane+.5-lanes/2)*laneWidth;
        const color = state?.lane === lane ? (state.correct?'#d7ff72':'#ff9984') : '#d2eacf';
        limb(ctx,[[worldX,top+2],[x,labelY+labelHeight/2]],2,color);
        labels.push({lane,x,color});
      }
    }
    ctx.globalAlpha = 1;
    for (const {lane,x,color} of labels) {
      box(ctx,x-labelWidth/2,labelY,labelWidth,labelHeight,color,8);
      box(ctx,x-labelWidth/2+2,labelY+2,labelWidth-4,labelHeight-4,'#213d34',6);
      const {rows,font} = fitLabel(ctx,options[lane].shortName,labelWidth-8,fontSize);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f7f9ea';
      rows.forEach((row,i) => ctx.fillText(row,x,labelY+labelHeight/2+(i-(rows.length-1)/2)*font*1.04,labelWidth-6));
      this.hitAreas.push({ x:x-labelWidth/2-2, y:labelY-3, w:labelWidth+4, h:labelHeight+6, lane });
    }
  }

  draw({ category = 'crops', lanes = 4, selected = 1.5, time = 0, gateTime = 1600, gateInterval=config.gateInterval, options, feedback, mood,
    timeStamp = time, runnerTime = time, finishAge = 0, preview = false, routeId='tokaido', hard=false }) {
    if (!this.resize()) return;
    this.gateRange=config.speed*gateInterval/1000;
    const {ctx,w,h} = this;
    const background=art[hard?'background_checkpoint':routeId==='tokaido'?'background_tokaido':routeId==='nikko'?'background_checkpoint':'background_nakasendo'];
    if(ready(background)&&ready(art.answer_gates_3variants)&&ready(art.traveler_running_4frames)) {
      this.watercolor({background,lanes,selected,time,gateTime,options,feedback,mood,timeStamp,runnerTime,finishAge,preview,hard});
      return;
    }
    const [sky,light,hills,field,stripe,kind] = palette[category] ?? palette.crops;
    this.horizon = h*(preview ? .48 : .32);
    const grad = ctx.createLinearGradient(0,0,0,this.horizon*1.5);
    grad.addColorStop(0,sky); grad.addColorStop(1,light);
    box(ctx,0,0,w,h,grad);
    ellipse(ctx,w*.79,h*.20,h*.052,h*.052,'#fff3b3');
    for (let i=0;i<4;i++) {
      const x = ((w*(.08+i*.30)-time*.002)%(w*1.2)+w*1.2)%(w*1.2)-w*.1;
      ellipse(ctx,x,h*(.19+(i%2)*.064),w*.11,h*.014,'#ffffff8e');
    }
    const y = this.horizon;
    poly(ctx,hills,[[0,y-h*.11],[w*.15,y-h*.19],[w*.32,y-h*.06],[w*.5,y-h*.13],[w*.64,y-h*.05],[w*.79,y-h*.20],[w,y-h*.09],[w,y+9],[0,y+9]]);
    if (kind === 'pine' || kind === 'snow') {
      poly(ctx,'#f5f4df',[[w*.095,y-h*.123],[w*.15,y-h*.19],[w*.22,y-h*.135],[w*.17,y-h*.145],[w*.148,y-h*.126],[w*.13,y-h*.145]]);
      poly(ctx,'#f5f4df',[[w*.737,y-h*.142],[w*.79,y-h*.20],[w*.86,y-h*.161],[w*.805,y-h*.165],[w*.787,y-h*.143]]);
    }
    box(ctx,0,y,w,h-y,field);
    const advance = time * config.speed / 1000;
    const repeat = config.drawDistance/15;
    for (let i=16;i>=0;i--) {
      const delta = i*repeat - advance%repeat;
      if (delta < -repeat) continue;
      const far = this.geometry(delta+repeat*.56);
      const near = this.geometry(delta);
      box(ctx,0,far.y,w,Math.max(0,near.y-far.y)+.5,stripe);
    }
    if (kind === 'lake') {
      poly(ctx,'#67acb6',[[0,y+h*.026],[w*.32,y+h*.046],[w*.23,y+h*.16],[w*.28,h],[0,h]]);
      for (let i=13;i>=0;i--) {
        const row=this.geometry(i*repeat-advance%repeat);
        box(ctx,w*.025,row.y,w*mix(.05,.16,row.p),1+row.p*2,'#b1dce0',2);
      }
    }
    const bottomWidth = w*1.081;
    poly(ctx,'#e2d69b',[[w*.415,y],[w*.585,y],[w/2+bottomWidth*.527,h],[w/2-bottomWidth*.527,h]]);
    poly(ctx,'#35464b',[[w*.43,y],[w*.57,y],[w/2+bottomWidth*.5,h],[w/2-bottomWidth*.5,h]]);
    for (let i=18;i>=0;i--) {
      const delta = i*repeat - advance%repeat;
      const far = this.geometry(delta+repeat*.48);
      const near = this.geometry(delta);
      for (let j=1;j<lanes;j++) {
        const n = j/lanes-.5;
        poly(ctx,'#f4eacdbb',[[w/2+far.width*n-far.width*.004,far.y],[w/2+far.width*n+far.width*.004,far.y],[w/2+near.width*n+near.width*.006,near.y],[w/2+near.width*n-near.width*.006,near.y]]);
      }
    }
    const gap = config.drawDistance/8;
    const cycle = Math.floor(advance/gap);
    for (let i=8;i>=0;i--) {
      const d = i*gap-advance%gap;
      const row = this.geometry(d);
      for (const side of [-1,1]) {
        const seed = ((cycle+i)*7+(side+1)*3)%11;
        const px = w/2+side*(row.width*.55+w*(.045+seed*.008)*mix(.3,1,row.p));
        ctx.save();
        ctx.translate(px,row.y+h*.006);
        scenery(ctx,kind,Math.min(w,h)*mix(.013,.103,row.p),seed);
        ctx.restore();
      }
    }
    this.hitAreas = [];
    this.gate(this.gateRange*.91,lanes,null,null,true);
    if (this.lane === null) this.lane = selected;
    const dt = limit(timeStamp-this.previousTime,0,68);
    this.previousTime = timeStamp;
    this.lane = mix(this.lane,selected,1-Math.exp(-dt/(config.laneMove/3.4)));
    const pos = this.geometry(0);
    if (!preview) {
      const x = w/2+(selected+.5-lanes/2)*pos.width/lanes;
      ellipse(ctx,x,pos.y+3,Math.min(33,w/(lanes*4)),7,'#dafa675c');
    }
    if (feedback) {
      const x = w/2+(feedback.lane+.5-lanes/2)*pos.width/lanes;
      const effectWidth = pos.width/lanes*.89;
      const color = feedback.correct ? '#e4ff80' : '#ff9c88';
      ctx.save();
      ctx.globalAlpha = .8;
      ctx.shadowBlur = 16;
      ctx.shadowColor = color;
      box(ctx,x-effectWidth/2,pos.y-58,effectWidth,4,color,2);
      box(ctx,x-effectWidth/2,pos.y-58,4,56,color,2);
      box(ctx,x+effectWidth/2-4,pos.y-58,4,56,color,2);
      ctx.restore();
    }
    if (options || preview) {
      const depth = Math.max(0,gateTime/1000*config.speed);
      this.gate(depth,lanes,options,finishAge>0?feedback:null);
    }
    runner(ctx,w/2+(this.lane+.5-lanes/2)*pos.width/lanes,pos.y,limit(Math.min(w,h)/410,.58,1.55),runnerTime,mood,finishAge);
  }
  watercolor({background,lanes,selected,time,gateTime,options,feedback,timeStamp,runnerTime,preview,hard}) {
    const {ctx,w,h}=this;
    this.horizon=h*.33;
    ctx.drawImage(background,0,0,w,h);
    const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const advance=(reduced?0:time)*config.speed/1000;
    const repeat=config.drawDistance/13;
    for(let i=13;i>=0;i--) {
      const far=this.geometry(i*repeat-advance%repeat+repeat*.4);
      const near=this.geometry(i*repeat-advance%repeat);
      for(let lane=1;lane<lanes;lane++) {
        const n=lane/lanes-.5;
        poly(ctx,'#fff4db99',[[w/2+far.width*n-1,far.y],[w/2+far.width*n+1,far.y],[w/2+near.width*n+2,near.y],[w/2+near.width*n-2,near.y]]);
      }
    }
    const p=this.geometry(Math.max(0,gateTime/1000*config.speed),this.gateRange);
    this.hitAreas=[];
    const sprite=art.answer_gates_3variants;
    const pos=this.geometry(0);
    const laneWidth=Math.max(p.width,w*.28)/lanes;
    if(options&&!preview) {
      const from=w/2+(selected+.5-lanes/2)*pos.width/lanes;
      const to=w/2+(selected+.5-lanes/2)*laneWidth;
      const far=laneWidth*.34,near=pos.width/lanes*.37;
      poly(ctx,'#3a745944',[[to-far,p.y],[to+far,p.y],[from+near,pos.y],[from-near,pos.y]]);
    }
    if(options||preview) for(let lane=0;lane<lanes;lane++) {
      const x=w/2+(lane+.5-lanes/2)*laneWidth;
      const gateWidth=Math.min(w/lanes,Math.max(12,laneWidth*.96));
      const gateHeight=gateWidth*1.18;
      const top=p.y-gateHeight*.887;
      const variant=hard?2:0;
      ctx.drawImage(sprite,variant*724,0,724,724,x-gateWidth/2,top,gateWidth,gateHeight);
      if(options) {
        const name=options[lane].shortName??options[lane].name;
        if(gateWidth>=28) {
          const limitChars=Math.max(2,Math.floor(gateWidth/7));
          const label=name.length>limitChars?name.slice(0,limitChars-1)+'…':name;
          ctx.fillStyle='#38291f';ctx.textAlign='center';ctx.textBaseline='middle';
          ctx.font='800 '+Math.max(9,Math.min(17,gateWidth/(label.length+1)*.65))+'px sans-serif';
          ctx.fillText(label,x,top+gateHeight*.375,gateWidth*.59);
        }
        if(lane===selected) {
          ctx.save();
          ctx.strokeStyle='#275e4f';ctx.lineWidth=Math.max(2,gateWidth*.042);
          ctx.strokeRect(x-gateWidth*.45,top+gateHeight*.1,gateWidth*.9,gateHeight*.79);
          ctx.fillStyle='#285f50';ctx.beginPath();
          ctx.moveTo(x-6,top-10);ctx.lineTo(x+6,top-10);ctx.lineTo(x,top-2);ctx.closePath();ctx.fill();
          ctx.restore();
        }
      }
      this.hitAreas.push({x:x-gateWidth/2,y:top,w:gateWidth,h:gateHeight,lane});
    }
    if(this.lane===null) this.lane=selected;
    const dt=limit(timeStamp-this.previousTime,0,68);
    this.previousTime=timeStamp;
    this.lane=mix(this.lane,selected,1-Math.exp(-dt/(config.laneMove/3.4)));
    const playerX=w/2+(this.lane+.5-lanes/2)*pos.width/lanes;
    const playerHeight=Math.min(h*.27,w*.31);
    const playerWidth=playerHeight*543/724;
    const frame=reduced?0:Math.floor(runnerTime/115)%4;
    const anchors=[[282,696],[278,689],[268,696],[254,689]];
    const [ax,ay]=anchors[frame];
    if(!preview) {
      ellipse(ctx,w/2+(selected+.5-lanes/2)*pos.width/lanes,pos.y,Math.min(42,w/lanes*.6),8,'#e9c36eaa');
      if(feedback) {
        const x=w/2+(feedback.lane+.5-lanes/2)*pos.width/lanes;
        ctx.save();
        if(feedback.correct) ctx.drawImage(sprite,724,0,724,724,x-pos.width/lanes/2,pos.y-pos.width/lanes*.95,pos.width/lanes,pos.width/lanes*1.07);
        ctx.fillStyle=feedback.correct?'#215e43':'#a14032'; ctx.font='bold 28px sans-serif';ctx.textAlign='center';ctx.fillText(feedback.correct?'✓':'×',x,pos.y-playerHeight-8);
        ctx.restore();
      }
    }
    ellipse(ctx,playerX,pos.y+1,playerWidth*.6,playerHeight*.06,'#64482f55');
    ctx.drawImage(art.traveler_running_4frames,frame*543,0,543,724,playerX-playerWidth*ax/543,pos.y-playerHeight*ay/724,playerWidth,playerHeight);
  }

}
