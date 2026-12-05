// ---- shared parser (works in browser and node) ----
const FA_DIGITS = {'۰':'0','۱':'1','۲':'2','۳':'3','۴':'4','۵':'5','۶':'6','۷':'7','۸':'8','۹':'9','٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9'};
function normDigits(s){ return s.replace(/[۰-۹٠-٩]/g, d => FA_DIGITS[d]); }
function normText(s){ return normDigits(s).replace(/ي/g,'ی').replace(/ك/g,'ک').replace(/‌/g,'‌').replace(/\s+/g,' ').trim(); }

const DIRS = ['غرب به شرق','شرق به غرب','شمال به جنوب','جنوب به شمال','سه وجهی گردان'];

function mul(m1, m2){ return [m1[0]*m2[0]+m1[2]*m2[1], m1[1]*m2[0]+m1[3]*m2[1], m1[0]*m2[2]+m1[2]*m2[3], m1[1]*m2[2]+m1[3]*m2[3], m1[0]*m2[4]+m1[2]*m2[5]+m1[4], m1[1]*m2[4]+m1[3]*m2[5]+m1[5]]; }

async function imagesOnPage(pdfjs, page, H){
  const ops = await page.getOperatorList();
  const O = pdfjs.OPS; let ctm=[1,0,0,1,0,0]; const stack=[]; const out=[];
  for(let i=0;i<ops.fnArray.length;i++){
    const fn=ops.fnArray[i], a=ops.argsArray[i];
    if(fn===O.save) stack.push(ctm.slice());
    else if(fn===O.restore) ctm=stack.pop()||[1,0,0,1,0,0];
    else if(fn===O.transform) ctm=mul(ctm,a);
    else if(fn===O.paintFormXObjectBegin){ stack.push(ctm.slice()); if(a&&a[0]) ctm=mul(ctm,a[0]); }
    else if(fn===O.paintFormXObjectEnd){ ctm=stack.pop()||ctm; }
    else if(fn===O.paintImageXObject || fn===O.paintInlineImageXObject){
      const w=Math.abs(ctm[0]), h=Math.abs(ctm[3]);
      const x=Math.min(ctm[4], ctm[4]+ctm[0]), yb=Math.min(ctm[5], ctm[5]+ctm[3]);
      out.push({id: typeof a[0]==='string'?a[0]:('inline'+i), x, top: H-(yb+h), w, h});
    }
  }
  return out;
}

// column definitions: header label -> key
const HEAD = {'کد':'code','گرید':'grade','تیپ':'type','آدرس':'addr','مسیر':'dir','ابعاد':'size','روشنایی':'light','نقشه':'map','تصویر':'photo','رزرو':'reserve','توضیحات':'notes'};

async function parsePdf(pdfjs, data, onProgress){
  const doc = await pdfjs.getDocument({data, verbosity:0}).promise;
  const rows=[]; let cols=null;
  for(let pn=1; pn<=doc.numPages; pn++){
    onProgress && onProgress(pn, doc.numPages);
    const page = await doc.getPage(pn);
    const H = page.getViewport({scale:1}).height;
    const tc = await page.getTextContent();
    const items = tc.items.filter(it=>it.str && it.str.trim()).map(it=>({s:normText(it.str), x:it.transform[4], w:it.width, top:H-it.transform[5]-(it.height||8)*0.8, cy:H-it.transform[5]-(it.height||8)*0.35}));
    const annots = (await page.getAnnotations()).filter(a=>a.url).map(a=>({url:a.url, x:a.rect[0], x2:a.rect[2], cy:H-(a.rect[1]+a.rect[3])/2}));
    const imgs = await imagesOnPage(pdfjs, page, H);

    // legend → direction icon ids (legend row near top)
    const legendTexts = items.filter(it=>DIRS.includes(it.s) && it.cy<75);
    const dirIcon = {};
    for(const im of imgs.filter(m=>m.top<68 && m.w<40)){
      // icon sits just to the right of its label (RTL)
      let best=null, bd=1e9;
      for(const lt of legendTexts){ const d=Math.abs(im.x-(lt.x+lt.w)); if(d<bd){bd=d;best=lt;} }
      if(best && bd<30) dirIcon[im.id]=best.s;
    }

    // header detection → column centers
    const heads = items.filter(it=>HEAD[it.s] && it.cy>90 && it.cy<140);
    if(heads.length>=6){
      cols={};
      for(const h of heads) cols[HEAD[h.s]] = h.x + h.w/2;
      const st = items.find(it=>it.s==='وضعیت' && it.cy<140); if(st) cols.status=st.x+st.w/2;
      const pr = items.find(it=>/^تعرف/.test(it.s) && it.cy<140) || items.find(it=>/اجاره/.test(it.s)&&it.cy<140);
      const mh = items.find(it=>it.s==='ماهانه' && it.cy<140);
      if(mh) cols.price = mh.x + mh.w/2 + 10; else if(pr) cols.price=pr.x;
      const loc = items.find(it=>it.s==='موقعیت شهری'&&it.cy<140); if(loc) cols.loc=loc.x+loc.w/2;
    }
    if(!cols) continue;
    const headerBottom = Math.max(...items.filter(it=>it.cy<140 && (HEAD[it.s]||it.s==='اکران'||/ناموت/.test(it.s))).map(it=>it.cy), 0);

    // row anchors: integer code in the code column
    const codeL = (cols.code+cols.grade)/2;
    const topLimit = headerBottom>0 ? headerBottom+3 : 70;
    const codeItems = items.filter(it=>it.x+it.w/2>codeL && it.x < 815 && it.cy>topLimit && it.cy<540 && /^[-\d]+$/.test(it.s)).sort((a,b)=>a.cy-b.cy);
    const anchors=[];
    for(const it of codeItems){
      const last=anchors[anchors.length-1];
      if(last && Math.abs(last.cy-it.cy)<3){ last.parts.push(it); }
      else anchors.push({cy:it.cy, parts:[it]});
    }
    for(const a of anchors){ a.code = a.parts.sort((p,q)=>p.x-q.x).map(p=>p.s).join('').replace(/-/g,''); }
    for(let i=anchors.length-1;i>=0;i--) if(!/^\d{1,5}$/.test(anchors[i].code)) anchors.splice(i,1);
    if(!anchors.length) continue;

    // column boundaries sorted by x
    const centers = Object.entries(cols).sort((a,b)=>a[1]-b[1]);
    const colOf = x => { let best=null,bd=1e9; for(const [k,c] of centers){ const d=Math.abs(x-c); if(d<bd){bd=d;best=k;} } return best; };
    const rowOf = cy => { let best=null,bd=1e9; for(const a of anchors){ const d=Math.abs(cy-a.cy); if(d<bd){bd=d;best=a;} } return bd<14?best:null; };

    const cells = new Map(anchors.map(a=>[a,{}]));
    for(const it of items){
      if(it.cy<=headerBottom || it.cy>540) continue;
      const r=rowOf(it.cy); if(!r) continue;
      let k = colOf(it.x + it.w/2);
      if(k==='type'||k==='dir') k='addr';
      if(k==='code') continue;
      (cells.get(r)[k] ||= []).push(it);
    }
    // direction icons
    for(const im of imgs){
      if(!dirIcon[im.id]) continue; if(im.top<68) continue;
      const r=rowOf(im.top+im.h/2); if(!r) continue;
      cells.get(r)._dir = dirIcon[im.id];
    }
    for(const an of annots){
      const r=rowOf(an.cy); if(!r) continue;
      if(/nshn\.ir|neshan|maps|goo\.gl|google/.test(an.url)) cells.get(r)._map=an.url;
      else if(/\.(jpe?g|png)$/i.test(an.url)) cells.get(r)._photo=an.url;
      else (cells.get(r)._map ||= an.url);
    }
    const joinRtl = arr => { const a=(arr||[]).slice().sort((p,q)=>(q.x+q.w)-(p.x+p.w)); let out=''; let prev=null;
      for(const it of a){ if(prev){ const gap = prev.x - (it.x+it.w); out += (gap>1.2?' ':''); } out+=it.s; prev=it; } return out; };
    const joinLtr = arr => (arr||[]).slice().sort((a,b)=>a.x-b.x).map(i=>i.s).join('');
    for(const a of anchors){
      const c=cells.get(a);
      rows.push({
        page: pn, code: a.code,
        grade: joinLtr(c.grade).replace(/\s/g,''),
        ...splitType(fixLigatures(joinRtl(c.addr))),
        size: joinLtr(c.size),
        price: joinLtr(c.price),
        loc: joinRtl(c.loc),
        status: joinLtr(c.status) + ' ' + joinRtl(c.status),
        reserve: joinRtl(c.reserve),
        notes: joinRtl(c.notes),
        dir: c._dir || '', map: c._map||'', photo: c._photo||''
      });
    }
  }
  rows.numPages = doc.numPages;
  return rows;
}
const TYPES=['عرشه پل','بیلبورد','روفوژ','رفوژ','سه وجهی','تابلو','پل عابر','دیوارنگاره','لایت باکس','استند'];
function splitType(s){
  s=s.trim();
  for(const t of TYPES){ if(s.startsWith(t)){ return {type: t==='رفوژ'?'روفوژ':t, addr: cleanAddr(s.slice(t.length).replace(/^\s*-?رفیوژ/,'رفیوژ'))}; } }
  return {type:'', addr: cleanAddr(s)};
}
const LIG = [['باال','بالا'],['استقالل','استقلال'],['عالمه','علامه'],['انقالب','انقلاب'],['تاالر','تالار'],['فوالدشهر','فولادشهر'],['فوالد','فولاد'],['االن','الان'],['کالنتری','کلانتری'],['گالب','گلاب'],['بالل','بلال'],['صالح','صلاح'],['اسالم','اسلام'],['سالمت','سلامت'],['کالهدوز','کلاهدوز'],['مالصدرا','ملاصدرا'],['جالل','جلال'],['هالل','هلال'],['بالغ','بلاغ'],['طالب','طلاب'],['فالح','فلاح'],['آزمایش','آزمایش'],['خالق','خلاق'],['کالس','کلاس'],['پالک','پلاک'],['بلوار','بلوار']];
function fixLigatures(s){
  s = s.replace(/(^|[\s،(])الله(?=$|[\s،)])/g,'$1لاله');
  for(const [a,b] of LIG) s=s.split(a).join(b);
  return s;
}
// استانداردسازی متن فارسی: حروف عربی، اعراب، فاصله‌ها، کلمه‌های چسبیده و خلاصه‌نویسی‌ها
const GLUED=[['خعطاءالملک','خیابان عطاءالملک'],['خوارزمیدید','خوارزمی، دید'],['منطقهصنعتی','منطقه صنعتی'],['کهندژوجه','کهندژ، وجه'],['تابلوراست','تابلو راست'],['تابلوچپ','تابلو چپ'],['فرای بورگ','فرایبورگ'],['غیرهمسطع','غیرهمسطح'],['بسمت','به سمت']];
function standardize(s){
  s = normDigits(s)
    .replace(/[يى]/g,'ی').replace(/[كڪ]/g,'ک').replace(/[ۀة]/g,'ه').replace(/[ؤ]/g,'و').replace(/[إأٱ]/g,'ا')
    .replace(/[\u064B-\u0652\u0670\u0640]/g,'')        // اعراب و کشیده
    .replace(/[\u200b\u200d\u200e\u200f\ufeff]/g,'')    // کاراکترهای نامرئی
    .replace(/[\u2013\u2014\u2012]/g,'-');
  for(const [a,b] of GLUED) s=s.split(a).join(b);
  s = s.replace(/([\u0600-\u06FF])(\d)/g,'$1 $2').replace(/(\d)([\u0600-\u06FF])/g,'$1 $2');   // وجه3 → وجه 3
  s = s.replace(/(^|[\s،(])خ\s+(?=[\u0600-\u06FF])/g,'$1خیابان ');                                // خ → خیابان
  s = s.replace(/\s*-\s*/g,' - ').replace(/^\s*-\s*/,'');
  s = s.replace(/\s*([،,])\s*/g,'، ').replace(/\s*\(\s*/g,' (').replace(/\s*\)\s*/g,') ').replace(/\)\s+([،,])/g,')$1');
  s = s.replace(/(^|\s)می\s+(?=[\u0600-\u06FF])/g,'$1می\u200c');                                // می + فعل با نیم‌فاصله
  s = s.replace(/\)\s+\d\s*$/,')');
  return s.replace(/\s+/g,' ').replace(/^[،\s-]+|[،\s-]+$/g,'').trim();
}
function cleanAddr(s){ return standardize(s); }
function cleanAddrOld(s){
  return s.replace(/\s*([،,])\s*/g,'، ').replace(/\(\s*/g,'(').replace(/\s*\)/g,')').replace(/\s+/g,' ').replace(/^[،\s-]+|[،\s-]+$/g,'').trim();
}

// ---- interpretation ----
function parseStatus(s){
  const t = normText(s);
  const m = t.match(/(1[34]\d\d)\s*\/\s*(\d{1,2})\s*\/\s*(\d{1,2})/);
  if(m){ const y=+m[1], mo=+m[2], d=+m[3]; return {kind:'date', y, mo, d, key:y*10000+mo*100+d, text:`${y}/${String(mo).padStart(2,'0')}/${String(d).padStart(2,'0')}`}; }
  // broken orders like "06/30 1406/" or "04 1405/10/"
  const y = t.match(/1[34]\d\d/); const nums = t.replace(/1[34]\d\d/,'').match(/\d{1,2}/g);
  if(y && nums && nums.length>=2){ let mo=+nums[0], d=+nums[1]; if(mo>12){[mo,d]=[d,mo];} const yy=+y[0]; return {kind:'date',y:yy,mo,d,key:yy*10000+mo*100+d,text:`${yy}/${String(mo).padStart(2,'0')}/${String(d).padStart(2,'0')}`}; }
  if(/آزاد/.test(t)) return {kind:'free', text:'آزاد'};
  if(/استعلام|استعالم/.test(t)) return {kind:'ask', text:'استعلام'};
  return {kind:'unknown', text:t};
}
function fmtNum(v){ return Number.isInteger(v)? String(v) : v.toFixed(2); }
function parseSize(s){
  const t=normDigits(s).replace(/\s/g,'').replace(/[xX*]/g,'×');
  const parts=t.split('×').map(p=>parseFloat(p.replace('/','.'))).filter(v=>!isNaN(v));
  if(parts.length!==2) return s;
  const [a,b]=parts.sort((p,q)=>p-q);
  return `${fmtNum(a)} × ${fmtNum(b)}`;
}
function parsePrice(s){ const d=normDigits(s).replace(/[^\d]/g,''); return d? Number(d):null; }

if(typeof module!=='undefined') module.exports={parsePdf,parseStatus,parseSize,parsePrice,fixLigatures,standardize};
