"use strict";

const CRM = (() => {
  const relationships = ["點頭之交","朋友","親友","同學","同事","合作夥伴","潛在合作夥伴","客戶","潛在客戶","投資人","顧問","供應商","其他"];
  const familiarity = ["初次認識","略有交流","普通熟悉","相當熟悉","高度信任"];
  const priority = ["優先維護","一般維護","暫無需求"];
  const methods = ["活動","朋友介紹","網路","工作","主動拜訪","其他"];
  const channels = ["LINE","電話","Email","實體會面","視訊","其他"];
  const owners = ["我答應對方","對方答應我","共同事項"];
  const statuses = ["待處理","進行中","等待回覆","已完成"];
  const resourceFields = {resources:"可提供的資源",needs:"目前的需求",collaboration:"可合作的方向",interests:"有興趣的領域"};
  const tagFields = {relationships:"關係分類",tags:"自訂標籤",...resourceFields};
  const contactFields = {...tagFields,familiarity:"熟悉程度",priority:"維護優先度",introducer:"介紹人",method:"認識方式",firstTalk:"初次交流內容",impression:"初次印象",likes:"興趣及喜好",next:"下次聯繫日期",interval:"聯繫週期",birthday:"生日提醒",favorite:"收藏",pinned:"置頂"};
  const collections = ["interactions","tasks","events","members","drafts","attachments","history","labels"];
  const records = new Map();
  let account = "", session = 0, ready = Promise.resolve(), filters = {}, sort = "added";
  const now = () => ymd(Date.now());
  const id = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36)+Math.random().toString(36).slice(2);
  const info = c => c?.crm || {};
  const unique = a => [...new Set(a.filter(Boolean))];
  const tags = s => unique(String(s || "").split(/[,，、\n]/).map(x=>x.trim()));
  const norm = s => String(s ?? "").normalize("NFKC").trim().toLowerCase();
  const includes = (s,q) => norm(s).includes(norm(q));
  const name = c => c?.name || c?.nameEn || (c ? "未命名" : "已移除的人脈");
  const person = key => cards.find(c=>c.id===key);
  const list = (type, test = ()=>true) => [...records.values()].filter(r=>r.type===type&&!r.deleted&&test(r));
  const byContact = (type,key) => list(type,r=>r.contactId===key);
  const keyOf = r => r.type+"/"+r.id;
  const storeKey = (uid,r) => uid+"/"+keyOf(r);
  const readLocal = uid => tx("crm","readonly",t=>t.objectStore("crm").getAll(IDBKeyRange.bound(uid+"/",uid+"/\uffff")));
  const writeLocal = (uid,rows) => tx("crm","readwrite",t=>{
    const store=t.objectStore("crm");
    rows.forEach(r=>store.put(r,storeKey(uid,r)));
  });
  function connect(uid = "", subscribe = false) {
    const token=++session;
    account=uid;
    records.clear();
    ready=(async()=>{
      await dbReadyP;
      if(token!==session)return;
      const rows=await readLocal(uid);
      if(token!==session)return;
      rows.forEach(r=>records.set(keyOf(r),r));
      if(uid&&subscribe){
        for(const type of collections){
          unsubs.push(F.onSnapshot(F.collection(fs,"users",uid,type),snap=>{
            if(token!==session)return;
            const changed=[];
            for(const change of snap.docChanges()){
              const r={...change.doc.data(),id:change.doc.id,type};
              if(change.type==="removed")r.deleted=true;
              records.set(keyOf(r),r);
              changed.push(r);
            }
            if(changed.length)writeLocal(uid,changed).catch(console.warn);
            render();
          },e=>{if(token===session){syncError=e.code;setSyncLabel();toast("CRM 同步中斷："+e.code)}}));
        }
      }
      render();
    })();
    ready.catch(e=>toast("無法開啟 CRM 資料："+e.message));
    return ready;
  }
  async function migrate(uid) {
    await ready;
    if(account!==uid||cloud?.uid!==uid)return;
    const key="cardbox.crm.migrated";
    if(localStorage.getItem(key)||localStorage.getItem("cardbox.localOwner")!==uid)return;
    const source=await readLocal("");
    if(account!==uid||cloud?.uid!==uid)return;
    for(const r of source.filter(r=>!r.deleted)){
      const ref=F.doc(fs,"users",uid,r.type,r.id);
      const current=await F.getDocFromServer(ref);
      if(account!==uid||cloud?.uid!==uid)return;
      if(!current.exists())await F.setDoc(ref,r);
    }
    localStorage.setItem(key,uid);
  }
  async function save(rows) {
    const token=session;
    await ready;
    if(token!==session)throw Error("帳號已切換");
    const uid=account;
    const next=rows.map(r=>({...r,id:r.id||id(),updatedAt:Date.now()}));
    if(uid&&cloud?.uid!==uid)throw Error("請等待登入狀態確認");
    if(uid&&next.length>500)throw Error("單次操作超過雲端批次上限");
    await writeLocal(uid,next);
    if(token!==session)throw Error("帳號已切換");
    next.forEach(r=>records.set(keyOf(r),r));
    if(uid){
      const batch=F.writeBatch(fs);
      next.forEach(r=>batch.set(F.doc(fs,"users",uid,r.type,r.id),r));
      bg(batch.commit());
    }
    render();
    return next;
  }
  const remove = r => save([{type:r.type,id:r.id,deleted:true}]);
  async function backup() {
    await ready;
    return collections.flatMap(type=>list(type));
  }
  async function restore(rows) {
    if(!Array.isArray(rows))return;
    const valid=rows.filter(r=>r&&collections.includes(r.type)&&typeof r.id==="string"&&/^[\w%-]+$/.test(r.id));
    let batch=[], bytes=0;
    for(const r of valid){
      const size=new TextEncoder().encode(JSON.stringify(r)).length;
      if(batch.length&&(bytes+size>7500000||batch.length>=100)){await save(batch);batch=[];bytes=0}
      batch.push(r);bytes+=size;
    }
    if(batch.length)await save(batch);
  }
  async function updateContact(c,patch) {
    const updated={...c,crm:{...info(c),...patch},updatedAt:Date.now()};
    if(cloud){
      const fields={updatedAt:updated.updatedAt};
      Object.entries(patch).forEach(([k,v])=>{fields["crm."+k]=v});
      bg(F.updateDoc(cref("cards",c.id),fields));
      const at=cloudCards.findIndex(x=>x.id===c.id);
      if(at>=0)cloudCards[at]=updated;
    }else await dbPut(updated);
    await reload();
    return updated;
  }
  const dateDays = (a,b) => Math.round((Date.parse(a)-Date.parse(b))/86400000);
  function addDays(day,n) {
    const value=Date.parse(day);
    return Number.isFinite(value)?new Date(value+n*86400000).toISOString().slice(0,10):"";
  }
  const timeline = c => byContact("interactions",c.id).sort((a,b)=>b.date.localeCompare(a.date)||b.createdAt-a.createdAt);
  const last = c => timeline(c).find(r=>r.date<=now())?.date||"";
  function lastContactLabel(c) {
    const date=last(c);
    if(!date)return "";
    const days=dateDays(now(),date);
    return days===0?"今天":days===1?"昨天":days+" 天前";
  }
  const activeTasks = () => list("tasks",r=>r.status!=="已完成");
  const hasTasks = c => activeTasks().some(r=>r.contactId===c.id);
  function reminder(c) {
    const x=info(c);
    const recurring=+x.interval>0?addDays(last(c)||x.reminderStart||metDateOf(c),+x.interval):"";
    const next=x.next&&x.next>last(c)?x.next:"";
    const due=[next,recurring].filter(Boolean).sort()[0]||"";
    const birthday=x.birthday?daysToBday(c):null;
    return {due,birthday,pending:Boolean(due&&due<=now()||birthday!==null&&birthday<=7)};
  }
  function matches(c) {
    const x=info(c);
    return (!filters.relationship||x.relationships?.includes(filters.relationship))
      && (!filters.familiarity||x.familiarity===filters.familiarity)
      && (!filters.priority||x.priority===filters.priority)
      && (!filters.industry||indsOf(c).includes(filters.industry))
      && (!filters.skill||c.skills?.some(v=>includes(v,filters.skill)))
      && (!filters.resources||x.resources?.some(v=>includes(v,filters.resources)))
      && (!filters.needs||x.needs?.some(v=>includes(v,filters.needs)))
      && (!filters.place||includes(c.metAt,filters.place))
      && (!filters.introducer||x.introducer===filters.introducer)
      && (!filters.metFrom||metDateOf(c)>=filters.metFrom)
      && (!filters.metTo||metDateOf(c)&&metDateOf(c)<=filters.metTo)
      && (!filters.lastFrom||last(c)>=filters.lastFrom)
      && (!filters.lastTo||last(c)&&last(c)<=filters.lastTo)
      && (!filters.tasks||(filters.tasks==="active"?hasTasks(c):(filters.tasks==="yes")===(byContact("tasks",c.id).length>0)))
      && (!filters.favorite||(filters.favorite==="yes")===Boolean(x.favorite))
      && (!filters.month||ymd(c.createdAt).slice(0,7)===now().slice(0,7));
  }
  const search = c => [...Object.keys(tagFields).flatMap(k=>info(c)[k]||[]),info(c).likes,info(c).firstTalk,info(c).impression,person(info(c).introducer)?.name];
  function compare(a,b) {
    const pinned=Number(Boolean(info(b).pinned))-Number(Boolean(info(a).pinned));
    if(pinned)return pinned;
    if(sort==="recent")return last(b).localeCompare(last(a))||(b.createdAt||0)-(a.createdAt||0);
    if(sort==="oldest")return last(a).localeCompare(last(b))||(a.createdAt||0)-(b.createdAt||0);
    if(sort==="name")return name(a).localeCompare(name(b),"zh-Hant");
    if(sort==="priority")return (priority.indexOf(info(a).priority)+4)%4-(priority.indexOf(info(b).priority)+4)%4;
    return (b.createdAt||0)-(a.createdAt||0);
  }

  const button = (label,action,cls="") => `<button class="btn ${cls}" type="button" data-crm="${esc(action)}">${esc(label)}</button>`;
  const section = (label,body,open=false) => body?`<details class="crm-section"${open?" open":""}><summary>${esc(label)}</summary><div class="crm-body">${body}</div></details>`:"";
  const field = (label,control) => `<label class="f">${esc(label)}${control}</label>`;
  const input = (key,label,value="",type="text",attrs="") => field(label,`<input name="${key}" type="${type}" value="${esc(value)}" ${attrs}>`);
  const area = (key,label,value="",attrs="") => field(label,`<textarea name="${key}" rows="3" ${attrs}>${esc(value)}</textarea>`);
  const select = (key,label,options,value="",empty="—") => field(label,`<select name="${key}">${empty===null?"":`<option value="">${esc(empty)}</option>`}${options.map(o=>{
    const [v,t]=Array.isArray(o)?o:[o,o];
    return `<option value="${esc(v)}"${String(value)===String(v)?" selected":""}>${esc(t)}</option>`;
  }).join("")}</select>`);
  const check = (key,label,checked) => `<label class="crm-check"><input type="checkbox" name="${key}"${checked?" checked":""}>${esc(label)}</label>`;
  const people = except => cards.filter(c=>c.id!==except).map(c=>[c.id,[name(c),orgLabel(orgsOf(c)[0]||{})].filter(Boolean).join("・")]).sort((a,b)=>a[1].localeCompare(b[1],"zh-Hant"));
  const row = (title,detail="",actions="") => `<article class="crm-row"><strong>${esc(title)}</strong>${detail?`<div class="crm-text">${esc(detail)}</div>`:""}${actions?`<div class="crm-actions">${actions}</div>`:""}</article>`;
  const blank = text => `<p class="hint">${esc(text)}</p>`;
  const link = c => c?button(name(c),"person:"+c.id):"";
  // 底部選單的分頁：整頁顯示（不是彈出視窗）
  const tabNames=["events","tasks","phonebook","graph"];
  function setTab(tab) {
    pageTab=tab;
    const brand=document.querySelector(".brand");if(brand)document.documentElement.style.setProperty("--brand-h",brand.offsetHeight+"px");
    document.documentElement.classList.toggle("on-page",!!tab);
    document.querySelectorAll(".crm-nav button").forEach(b=>{if((b.dataset.crm===(tab||"clear")))b.setAttribute("aria-current","page");else b.removeAttribute("aria-current")});
  }
  function pagePanel(tab,title,html) {
    setTab(tab);panel(title,html);sheetRoot=true;$("#sheet").classList.add("is-root");
  }
  function panel(title,html) {
    openSheet(`<div class="sheet-head"><h2>${esc(title)}</h2><button class="x" type="button" data-close aria-label="關閉">×</button></div><div class="crm-panel">${html}</div>`);
  }
  function form(title,body,onSave,back) {
    panel(title,`<form class="crm-form">${body}<div class="crm-actions"><button class="btn primary" type="submit">儲存</button>${back?button("返回","back"): `<button class="btn" type="button" data-close>取消</button>`}</div></form>`);
    if(back)$("#sheet [data-crm=back]").onclick=back;
    $("#sheet .crm-form").onsubmit=async e=>{
      e.preventDefault();
      const submit=e.submitter;
      const data=Object.fromEntries(new FormData(e.currentTarget));
      if(submit)submit.disabled=true;
      try{await onSave(data)}catch(err){toast(err.message||"儲存失敗");if(submit)submit.disabled=false}
    };
  }
  function tagInput(key,c) {
    const history=unique([...(key==="relationships"?relationships:[]),...cards.flatMap(p=>info(p)[key]||[]),...list("labels",r=>r.field===key).map(r=>r.label)]);
    const current=info(c)[key]||[];
    return `<div class="crm-tagfield">${input(key,tagFields[key],current.join("，"),"text",'placeholder="以逗號分隔標籤"')}${history.length?section("選取標籤",input("labelLookup","搜尋歷史標籤","","search") +`<div class="crm-actions">${history.map(v=>`<button type="button" class="chip" data-tag="${esc(v)}" aria-pressed="${current.includes(v)}">${esc(v)}</button>`).join("")}</div>`):""}</div>`;
  }
  function profileFields(c) {
    const x=info(c);
    return section("關係與標籤",tagInput("relationships",c)+select("familiarity","熟悉程度",familiarity,x.familiarity)+select("priority","維護優先度",priority,x.priority)+tagInput("tags",c)+area("likes","興趣及喜好",x.likes)+check("favorite","收藏",x.favorite)+check("pinned","置頂",x.pinned))
      +section("資源與需求",Object.keys(resourceFields).map(k=>tagInput(k,c)).join(""))
      +section("認識來源",select("introducer","介紹人",people(c.id),x.introducer)+select("method","認識方式",methods,x.method)+area("firstTalk","初次交流內容",x.firstTalk)+area("impression","初次印象",x.impression))
      +section("聯繫提醒",input("next","下次聯繫日期",x.next,"date")+select("interval","週期",[[0,"不提醒"],...[7,14,30,60,90].map(n=>[n,`每 ${n} 天聯繫`]),["custom","自訂週期"]],[0,7,14,30,60,90].includes(+x.interval||0)?(+x.interval||0):"custom",null)+input("custom","自訂天數",x.interval||"","number",'min="1" max="3650"')+check("birthday","生日提醒（提前 7 天）",x.birthday));
  }
  function profileChanges(form,c) {
    const x=info(c), d=Object.fromEntries(new FormData(form));
    const patch={};
    Object.keys(tagFields).forEach(k=>patch[k]=tags(d[k]));
    ["familiarity","priority","likes","introducer","method","firstTalk","impression","next"].forEach(k=>patch[k]=d[k].trim());
    ["favorite","pinned","birthday"].forEach(k=>patch[k]=d[k]==="on");
    patch.interval=Number(d.interval==="custom"?d.custom:d.interval);
    if(d.interval==="custom"&&(!Number.isInteger(patch.interval)||patch.interval<1||patch.interval>3650))throw Error("請輸入自訂天數");
    if(patch.interval>0)patch.reminderStart=patch.interval===x.interval?(x.reminderStart||now()):now();
    return Object.fromEntries(Object.entries(patch).filter(([k,v])=>{
      if(x[k]===undefined)return Array.isArray(v)?v.length>0:Boolean(v);
      return JSON.stringify(v)!==JSON.stringify(x[k]);
    }));
  }
  async function rememberProfileLabels(c,patch) {
    const x=info(c);
    const seen=new Set(list("labels").map(r=>r.field+"\0"+r.label));
    const known=Object.keys(tagFields).flatMap(field=>unique([...(x[field]||[]),...(patch[field]||[])]).filter(label=>!seen.has(field+"\0"+label)).map(label=>({type:"labels",field,label})));
    for(let i=0;i<known.length;i+=200)await save(known.slice(i,i+200));
  }
  function bindProfileFields(form) {
    form.addEventListener("input",e=>{
      if(e.target.name!=="labelLookup")return;
      e.target.closest(".crm-tagfield").querySelectorAll("[data-tag]").forEach(b=>b.hidden=!includes(b.dataset.tag,e.target.value));
    });
    form.addEventListener("click",e=>{
      const b=e.target.closest("[data-tag]");if(!b)return;
      const target=b.closest(".crm-tagfield").querySelector("input");
      const values=tags(target.value),v=b.dataset.tag;
      target.value=(values.includes(v)?values.filter(s=>s!==v):[...values,v]).join("，");
      b.setAttribute("aria-pressed",String(tags(target.value).includes(v)));
    });
  }
  function openFilters() {
    const x=filters, yesNo=[["yes","有"],["no","無"]];
    form("進階篩選",
      select("relationship","關係分類",unique([...relationships,...cards.flatMap(c=>info(c).relationships||[])]),x.relationship,"全部")
      +select("familiarity","熟悉程度",familiarity,x.familiarity,"全部")
      +select("priority","維護優先度",priority,x.priority,"全部")
      +select("industry","產業",allIndustries(),x.industry,"全部")
      +input("skill","專長",x.skill)+input("resources","可提供的資源",x.resources)+input("needs","目前的需求",x.needs)+input("place","認識場合",x.place)
      +select("introducer","介紹人",people(),x.introducer,"全部")
      +input("metFrom","認識日期起",x.metFrom,"date")+input("metTo","認識日期迄",x.metTo,"date")
      +input("lastFrom","最後聯繫日期起",x.lastFrom,"date")+input("lastTo","最後聯繫日期迄",x.lastTo,"date")
      +select("tasks","待辦事項",[...yesNo,["active","有未完成待辦"]],x.tasks,"全部")+select("favorite","收藏",yesNo,x.favorite,"全部")
      +select("sort","排序",[["added","最近新增"],["recent","最近互動"],["oldest","最久未聯繫"],["name","姓名"],["priority","維護優先度"]],sort,null)
      +button("清除所有篩選","clear"),
      d=>{const {sort:order,...rest}=d;sort=order;filters=rest;closeSheet();render()});
    $("#sheet .crm-form button[type=submit]").textContent="套用";
  }
  function home() {
    const contacts=cards.filter(c=>reminder(c).pending).length;
    const month=cards.filter(c=>ymd(c.createdAt).slice(0,7)===now().slice(0,7)).length;
    $("#crmStats").innerHTML=[["總人脈",cards.length,"clear"],["待聯繫",contacts,"reminders"],["待辦事項",activeTasks().length,"tasks"],["本月新增",month,"month"]].map(([label,n,action])=>`<button type="button" data-crm="${action}"><b>${action==="month"&&n?"+"+n:n}</b><span>${label}</span></button>`).join("");
    const filterButton=$("#crmFilter");
    const active=Object.values(filters).some(Boolean);
    filterButton.classList.toggle("is-active",active);
    filterButton.setAttribute("aria-label",active?"進階篩選・已套用":"進階篩選");
  }
  function reminders() {
    panel("待聯繫",blank("站內提醒")+ (cards.filter(c=>reminder(c).pending).map(c=>{
      const r=reminder(c);
      return row(name(c),[r.due&&r.due<=now()?"聯繫日期 "+r.due:"",r.birthday!==null&&r.birthday<=7?bdayLabel(c):""].filter(Boolean).join("・"),button("查看人脈","person:"+c.id));
    }).join("")||blank("目前沒有到期提醒")));
  }


  const get = (type,key) => records.get(type+"/"+key);
  const openPerson = key => {const c=person(key);if(c)showDetail(c);else toast("找不到這位人脈")};
  const attachmentLinks = (keys=[]) => keys.map(key=>{
    const a=get("attachments",key);
    return a&&!a.deleted?button("下載 "+a.name,"attachment:"+key):"";
  }).join("");
  async function makeAttachment(blob,filename,key=id()) {
    if(blob.size>5000000)throw Error("單個附件上限 5 MB");
    const data=await toDataURL(blob);
    const root={type:"attachments",id:key,name:filename};
    if(data.length<=850000)return [{...root,data}];
    const parts=data.match(/[\s\S]{1,850000}/g).map((value,i)=>({type:"attachments",id:key+"_"+i,data:value}));
    return [{...root,parts:parts.map(p=>p.id)},...parts];
  }
  function discardAttachment(key) {
    const r=get("attachments",key);
    return [key,...(r?.parts||[])].map(id=>({type:"attachments",id,deleted:true}));
  }
  async function attachmentBlob(r) {
    if(r?.data)return fromDataURL(r.data);
    const parts=r?.parts?.map(key=>get("attachments",key)?.data);
    if(!parts?.length||parts.some(p=>!p))throw Error("附件尚未同步完成");
    return fromDataURL(parts.join(""));
  }
  function interactionForm(c,r={}) {
    form(r.id?"編輯互動":"新增互動",
      input("date","互動日期",r.date||now(),"date",'required max="'+now()+'"')
      +select("channel","互動方式",channels,r.channel||"LINE",null)
      +area("text","交流內容",r.text,'required maxlength="12000"')+area("next","後續事項",r.next,'maxlength="12000"')
      +field("新增附件（每個上限 5 MB）",'<input type="file" name="file">')
      +(r.attachments?.length?check("detach","移除既有附件"): ""),
      async d=>{
        if(!d.text.trim())throw Error("請輸入交流內容");
        const files=d.file?.size?await makeAttachment(d.file,d.file.name):[];
        const attachments=[...(d.detach?[]:r.attachments||[]),...(files.length?[files[0].id]:[])];
        await save([{...r,type:"interactions",contactId:c.id,date:d.date,channel:d.channel,text:d.text.trim(),next:d.next.trim(),attachments,createdAt:r.createdAt||Date.now()},
          ...files,...(d.detach?(r.attachments||[]).flatMap(discardAttachment):[])]);
        openPerson(c.id);
      },()=>openPerson(c.id));
  }
  function taskForm(r={},back=taskPage) {
    form(r.id?"編輯待辦":"新增待辦",
      select("contactId","關聯人脈",people(),r.contactId,"請選擇")+area("text","待辦內容",r.text,'required maxlength="12000"')
      +input("date","截止日期",r.date,"date")+select("priority","優先程度",["高","一般","低"],r.priority||"一般",null)
      +select("owner","責任歸屬",owners,r.owner||owners[0],null)+select("status","進度",statuses,r.status||statuses[0],null),
      async d=>{if(!person(d.contactId)||!d.text.trim())throw Error("請選擇人脈並輸入待辦內容");await save([{...r,...d,type:"tasks",text:d.text.trim(),createdAt:r.createdAt||Date.now()}]);back()},back);
  }
  function taskRow(t,context="") {
    const prefix=context?context+"~":"";
    return row(t.text,[name(person(t.contactId)),t.date||"未排日期",t.priority,t.owner,t.status].filter(Boolean).join("・"),
      button("編輯","task-edit:"+prefix+t.id)+(t.status!=="已完成"?button("完成","task-done:"+prefix+t.id):"")
      +(t.date?button("匯出 ICS","ics:"+t.id):"")+(context?"":link(person(t.contactId)))+button("刪除","task-del:"+prefix+t.id,"danger"));
  }
  function taskPage() {
    const today=now(), day=new Date(today+"T12:00").getDay(), sunday=addDays(today,(7-day)%7);
    const group=t=>t.status==="已完成"?"已完成":!t.date?"未排日期":t.date<today?"逾期":t.date===today?"今日":t.date<=sunday?"本週":"未來";
    const all=list("tasks").sort((a,b)=>(a.date||"9999").localeCompare(b.date||"9999")||["高","一般","低"].indexOf(a.priority)-["高","一般","低"].indexOf(b.priority));
    pagePanel("tasks","待辦事項",button("新增待辦","task-new","primary")+button("匯出未完成待辦 ICS","ics-all")+
      ["逾期","今日","本週","未來","未排日期","已完成"].map(k=>section(k,all.filter(t=>group(t)===k).map(t=>taskRow(t)).join(""),k!=="已完成")).join("")+
      (all.length?"":blank("目前沒有待辦事項")));
  }
  function detail(c) {
    const x=info(c), intro=person(x.introducer), introduced=cards.filter(p=>info(p).introducer===c.id);
    const pending=reminder(c), lastDate=last(c);
    const kv=(k,v)=>Array.isArray(v)?kv(k,v.join("、")):v?row(k,v):"";
    const source=kv("認識日期",metDateLabel(c))+kv("認識場合",c.metAt)+kv("認識方式",x.method)
      +kv("初次交流內容",x.firstTalk)+kv("初次印象",x.impression)
      +(intro?row("介紹人","",link(intro)):"")+(introduced.length?row("曾介紹的人脈","",introduced.map(link).join("")):"");
    const currentEvents=byContact("members",c.id).map(r=>get("events",r.eventId)).filter(e=>e&&!e.deleted);
    const history=byContact("history",c.id).sort((a,b)=>b.date.localeCompare(a.date));
    return `<div class="crm-actions"><button class="btn primary" type="button" id="editBtn">編輯</button>${button(x.favorite?"取消收藏":"收藏","favorite:"+c.id)}${button(x.pinned?"取消置頂":"置頂","pinned:"+c.id)}</div>`
      +section("關係與標籤",kv("關係分類",x.relationships)+kv("熟悉程度",x.familiarity)+kv("維護優先度",x.priority)+kv("標籤",x.tags)+kv("興趣及喜好",x.likes)
      +kv("公司及職稱歷史",history.map(r=>r.date+" "+r.orgs.map(o=>[orgLabel(o),o.title].filter(Boolean).join("／")).join("、")).join("\n")))
      +section("資源與需求",Object.entries(resourceFields).map(([k,v])=>kv(v,x[k])).join(""))
      +section("認識來源",source+(currentEvents.length?row("參與活動","",currentEvents.map(e=>button(e.name,"event:"+e.id)).join("")):""))
      +section("互動紀錄",(lastDate?kv("最後聯繫",lastDate+"・"+dateDays(now(),lastDate)+" 天前"):"")
        +(pending.due?row("下次聯繫",pending.due,button("匯出 ICS","ics-reminder:"+c.id)):"")+(x.birthday?kv("生日提醒","已開啟"):"")
        +button("新增互動","interaction-new:"+c.id)+timeline(c).map(r=>row(r.date+"・"+r.channel,[r.text,r.next?"後續事項 "+r.next:""].filter(Boolean).join("\n"),
          attachmentLinks(r.attachments)+(r.channel==="實體會面"||r.channel==="視訊"?button("匯出 ICS","ics-interaction:"+r.id):"")+button("編輯","interaction-edit:"+r.id)+button("刪除","interaction-del:"+r.id,"danger"))).join(""),true)
      +section("待辦事項",button("新增待辦","task-new:"+c.id)+byContact("tasks",c.id).map(t=>taskRow(t,c.id)).join(""));
  }
  async function orgHistory(before,after) {
    if(!before||JSON.stringify(orgsOf(before))===JSON.stringify(orgsOf(after))||!orgsOf(before).length)return;
    await save([{type:"history",id:id(),contactId:after.id,date:now(),orgs:orgsOf(before)}]);
  }
  function eventForm(e={}) {
    form(e.id?"編輯活動":"新增活動",input("name","活動名稱",e.name,"text","required")+input("date","活動日期",e.date||now(),"date","required")
      +input("location","活動地點",e.location)+input("host","主辦單位",e.host)+area("notes","活動備註",e.notes),
      async d=>{if(!d.name.trim())throw Error("請輸入活動名稱");const [r]=await save([{...e,...d,name:d.name.trim(),type:"events"}]);eventPage(r.id)},events);
  }
  function events() {
    pagePanel("events","活動",button("新增活動","event-new","primary")+ (list("events").sort((a,b)=>b.date.localeCompare(a.date)).map(e=>
      row(e.name,[e.date,e.location,e.host].filter(Boolean).join("・"),button("查看活動","event:"+e.id))).join("")||blank("目前沒有活動")));
  }
  function memberRecord(eventId,contactId,isNew=false) {
    const prev=list("members",r=>r.eventId===eventId&&r.contactId===contactId)[0];
    return prev||{type:"members",id:eventId+"_"+contactId,eventId,contactId,isNew};
  }
  const eventPrefill = e => ({metAt:[e.name,e.location].filter(Boolean).join("・"),metDate:e.date,crm:{method:"活動"}});
  function eventPage(key,meeting=false) {
    const e=get("events",key);
    if(!e||e.deleted){events();return}
    const members=list("members",r=>r.eventId===key&&person(r.contactId));
    const drafts=list("drafts",r=>r.eventId===key);
    const participants=members.map(r=>person(r.contactId));
    const prospects=participants.filter(c=>info(c).relationships?.includes("潛在合作夥伴")||info(c).collaboration?.length);
    const tasks=activeTasks().filter(t=>participants.some(c=>c.id===t.contactId));
    const attach=`<form id="crmMember" class="crm-form">${select("person","加入既有人脈",people().filter(([id])=>!participants.some(c=>c.id===id)),"","請選擇")}<button type="submit" class="btn">加入活動</button></form>`;
    panel(meeting?"聚會模式・"+e.name:e.name,
      row(e.date,[e.location,e.host,e.notes].filter(Boolean).join("\n"))+
      `<div class="crm-actions">${button(meeting?"返回活動":"進入聚會模式",(meeting?"event:":"meeting:")+key,"primary")}${button("活動列表","events")}${button("編輯","event-edit:"+key)}${button("刪除","event-del:"+key,"danger")}</div>`
      +(meeting?`<div class="crm-actions">${button("連續掃描","event-scan:"+key,"primary")}${button("新增人脈","event-contact:"+key)}${button("建立速記","event-memo:"+key)}<span class="btn filebtn">暫存名片照片<input type="file" id="crmDraftPhotos" accept="image/*" multiple aria-label="暫存名片照片"></span></div>`:"")
      +section("認識的人脈・"+members.length+" 位（新增 "+members.filter(r=>r.isNew).length+" 位）",
        attach+members.map(r=>row(name(person(r.contactId)),"",link(person(r.contactId))+button("移出活動","member-del:"+r.id))).join(""),true)
      +section("潛在合作人脈・"+prospects.length,prospects.map(link).join("")||blank("目前沒有潛在合作人脈"))
      +section("尚未整理的名片・"+drafts.length,drafts.map(d=>row(d.name,d.date,button("整理成新名片","draft:"+d.id)+button("加入既有人脈","draft-link:"+d.id)+button("刪除","draft-del:"+d.id,"danger"))).join("")||blank("目前沒有待整理名片"),true)
      +section("活動速記",memos.filter(m=>m.eventId===key).map(m=>row(m.text||"語音速記",fmtTime(m.createdAt))).join("")+button("開啟速記收件匣","inbox"))
      +section("尚未完成的待辦・"+tasks.length,tasks.map(t=>taskRow(t)).join("")||blank("目前沒有未完成待辦")));
    $("#crmMember").onsubmit=async ev=>{ev.preventDefault();const contactId=new FormData(ev.currentTarget).get("person");if(!contactId)return;try{await save([memberRecord(key,contactId)]);eventPage(key,meeting)}catch(err){toast(err.message)}};
    if(meeting)$("#crmDraftPhotos").onchange=async ev=>{try{for(const f of ev.target.files)await stash(key,f,f.name);eventPage(key,true)}catch(err){toast(err.message)}};
  }
  async function stash(eventId,file,filename="掃描名片") {
    let image=await shrink(file,1500,.78);
    if(image.size>650000)image=await shrink(image,1000,.65);
    const [a]=await makeAttachment(image,filename);
    await save([a,{type:"drafts",id:id(),eventId,attachment:a.id,name:filename,date:now()}]);
  }
  async function finishEventContact(c,context,draft,isNew=true) {
    if(!context)return;
    const e=get("events",context);
    if(!e||e.deleted)return;
    const member=memberRecord(context,c.id,isNew);
    await save([member,...(draft?[{type:"drafts",id:draft.id,deleted:true},{type:"attachments",id:draft.attachment,deleted:true}]:[])]);
  }
  function linkDraft(r,e,f) {
    form("將名片照片加入既有人脈",select("person","選擇人脈",people(),"","請選擇"),async d=>{
      const c=person(d.person);
      if(!c)throw Error("請先選擇人脈");
      const blob=await fromDataURL(f.data), photoId="draft_"+r.id;
      const photoIds=unique([...photoKeys(c),photoId]);
      await photoPut(photoId,blob);
      const thumb=c.thumb||await toDataURL(await shrink(blob,240,.6));
      await dbPut({...c,photoIds,hasPhoto:true,thumb,updatedAt:Date.now()},c);
      await finishEventContact(c,e.id,r,false);
      await reload();eventPage(e.id,true);toast("已加入名片照片");
    },()=>eventPage(e.id));
  }
  async function attachMemo(m,c) {
    const media=m.hasAudio?await audioGet(m.id):null;
    if(m.hasAudio&&!media)throw Error("目前無法取得錄音");
    const suffix=media?.type.includes("webm")?".webm":media?.type.includes("mp4")?".m4a":"";
    const files=media?await makeAttachment(media,"速記錄音"+suffix,"audio_"+m.id):[];
    await save([{type:"interactions",id:"memo_"+m.id,contactId:c.id,date:ymd(m.createdAt),channel:"其他",text:[m.text,m.place].filter(Boolean).join("\n"),createdAt:m.createdAt,attachments:files.length?[files[0].id]:[]},...files,...(m.eventId&&get("events",m.eventId)&&!get("events",m.eventId).deleted?[memberRecord(m.eventId,c.id)]:[])]);
    await memoDel(m.id);
    await reload();
    openPerson(c.id);
  }
  function memoPicker(m) {
    form("將速記附加至人脈",select("person","選擇人脈",people(),"","請選擇"),d=>{
      const c=person(d.person);
      if(!c)throw Error("請先選擇人脈");
      return attachMemo(m,c);
    },showInbox);
  }
  async function removeContact(c) {
    const patch=cards.filter(p=>info(p).introducer===c.id).map(p=>updateContact(p,{introducer:""}));
    const recordsToDelete=[...byContact("interactions",c.id),...byContact("tasks",c.id),...byContact("members",c.id),...connections().filter(r=>r.peerId===c.id),...byContact("history",c.id)];
    const attachments=recordsToDelete.flatMap(r=>r.attachments||[]).flatMap(discardAttachment);
    const rows=[...recordsToDelete.map(r=>({type:r.type,id:r.id,deleted:true})),...attachments];
    for(let i=0;i<rows.length;i+=200)await save(rows.slice(i,i+200));
    await Promise.all(patch);
  }


  function graphProject() {
    form("新增人脈網專案",input("name","專案名稱","","text",'required maxlength="80"'),async data=>{
      const name=data.name.trim();
      if(!name)throw Error("請輸入專案名稱");
      const [project]=await save([{type:"events",kind:"project",name,date:now()}]);
      graph(project.id,true);
    },()=>graph());
  }
  const lineKinds={partner:["合作","#258455"],referral:["引薦","#8750ab"],customer:["商務往來","#286ba6"],friend:["朋友","#a65d23"]};
  const bubbleKinds={investor:["投資人","green"],lead:["潛在客戶","red"],partner:["合作夥伴","teal"],client:["客戶","blue"],advisor:["顧問","purple"],friend:["朋友","amber"]};
  const connections=()=>list("members",r=>r.peerId&&Object.hasOwn(lineKinds,r.relation));
  const pair=(a,b)=>[a,b].sort();
  const connectionId=(a,b)=>"edge_"+pair(a,b).map(v=>encodeURIComponent(v).replaceAll("_","%5F")).join("_");
  const connection=(a,b)=>connections().find(r=>pair(r.contactId,r.peerId).join("\0")===pair(a,b).join("\0"));
  function bubbleKind(c) {
    const x=info(c);
    if(Object.hasOwn(bubbleKinds,x.bubble))return x.bubble;
    if(x.bubble==="neutral")return "";
    return Object.keys(bubbleKinds).find(k=>x.relationships?.includes(bubbleKinds[k][0]))||"";
  }
  // 人脈網：力導向網路圖。大圓是分組（產業／專案活動／關係），人脈縮成小點；圓圈和小點都能拖著跑，背景可拖曳平移，雙指或滾輪縮放。
  let graphGroupBy="industry";
  try{graphGroupBy=localStorage.getItem("cardbox.graphBy")||"industry"}catch(e){}
  const groupKinds={industry:["依產業","#d9894a"],event:["依專案／活動","#5fb8a6"],rel:["依關係","#9a86e0"]};
  const dotTones={green:"#4fae73",red:"#e0606a",teal:"#4fb3a6",blue:"#6aa0dc",purple:"#a77ad0",amber:"#e3a650",neutral:"#e08a4f"};
  function graph(selected="", editing=false) {
    pagePanel("graph","人脈網",`<p class="hint" id="crmGraphLabel"></p>
      <div id="crmGraph" class="crm-graph net"><canvas aria-hidden="true"></canvas><div class="net-head"><button type="button" class="net-close" aria-label="離開全螢幕">×</button><div><strong>人脈網</strong><small>誰跟誰有關係</small></div></div><div class="net-pop" hidden></div><div class="net-tools"><button type="button" data-crm="graph-in" aria-label="放大" title="放大"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M11 8v6M8 11h6"/></svg></button><button type="button" data-crm="graph-out" aria-label="縮小" title="縮小"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11h6"/></svg></button><button type="button" data-crm="graph-reset" aria-label="重設視角" title="重設視角"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg></button><button type="button" id="graphFull" aria-label="全螢幕" title="全螢幕"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="net-exp" d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><path class="net-col" d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg></button></div></div>
      <div class="graph-legend"><span class="net-key-hub">大圓：分組</span><span class="net-key-dot">小點：人脈</span>${Object.values(lineKinds).map(([label,color])=>`<span style="--legend-color:${color}">${label}</span>`).join("")}<span class="graph-dotted">名片介紹人</span></div>
      <div id="crmGraphLinks" class="crm-actions"></div>

      <form id="crmGraphFilters" class="crm-form">${select("group","分組方式",Object.entries(groupKinds).map(([k,[l]])=>[k,l]),editing?"event":graphGroupBy,null)}${select("industry","產業",allIndustries(),"","全部")}${select("rel","關係",unique([...relationships,...cards.flatMap(c=>info(c).relationships||[])]),"","全部")}${select("event","專案或活動",list("events").map(r=>[r.id,r.name]),selected,"全部人脈")}</form>
      <div class="crm-actions">${button("新增專案","graph-new","primary")}<button class="btn" type="button" id="graphPeopleEdit" aria-pressed="false">編輯</button><button class="btn" type="button" id="graphEdit">編輯專案成員</button><button class="btn primary" type="button" id="graphSave" hidden>儲存連線</button><button class="btn" type="button" id="graphCancel" hidden>取消</button></div>
      <div id="graphTools" hidden><div id="graphPicked" role="status"></div><div class="crm-actions">${select("bubble","圓點顏色",[["auto","依關係自動"],["neutral","橘色"],...Object.entries(bubbleKinds).map(([k,[label,color]])=>[k,label+"・"+({green:"綠色",red:"紅色",teal:"青綠",blue:"藍色",purple:"紫色",amber:"金黃"})[color]])],"auto",null)}<button id="bubbleSave" type="button" class="btn" disabled>套用顏色</button>${select("line","關係線",Object.entries(lineKinds).map(([k,[label]])=>[k,label]),"partner",null)}<button id="lineSave" type="button" class="btn primary" disabled>儲存關係線</button><button id="lineDelete" type="button" class="btn danger" hidden>移除關係線</button><button id="graphClear" type="button" class="btn">清除選取</button></div></div>
      <label class="f" id="graphSearch" hidden>搜尋人脈<input type="search" placeholder="姓名、公司或職稱"></label>`);
    const stage=$("#crmGraph"), canvas=stage.querySelector("canvas"), ctx=canvas.getContext("2d"), pop=stage.querySelector(".net-pop");
    const filters=$("#crmGraphFilters"), selector=filters.elements.event, groupSel=filters.elements.group;
    const edit=$("#graphEdit"), saveButton=$("#graphSave"), cancel=$("#graphCancel"), search=$("#graphSearch");
    const members=key=>list("members",r=>r.eventId===key);
    const initial=key=>new Set(members(key).map(r=>r.contactId));
    const original=initial(selected), linked=new Set(original);
    const tools=$("#graphTools"), peopleEdit=$("#graphPeopleEdit"), bubbleSelect=tools.querySelector("[name=bubble]"), lineSelect=tools.querySelector("[name=line]");
    const bubbleSave=$("#bubbleSave"), lineSave=$("#lineSave"), lineDelete=$("#lineDelete");
    let peopleEditing=false, picked=[];
    const refreshTools=()=>{
      const [a,b]=picked, existing=b?connection(a,b):null;
      $("#graphPicked").textContent=picked.length?picked.map(key=>name(person(key))).join(" ↔ "):"點一個圓點改顏色，或點兩個圓點設定關係線";
      bubbleSave.disabled=picked.length!==1;lineSave.disabled=picked.length!==2;lineDelete.hidden=!existing;
      const color=info(person(a)).bubble;
      bubbleSelect.value=Object.hasOwn(bubbleKinds,color)||color==="neutral"?color:"auto";
      lineSelect.value=existing?.relation||"partner";
    };
    const editMode=()=>{
      edit.hidden=editing||peopleEditing||!selector.value;saveButton.hidden=cancel.hidden=!editing;
      search.hidden=!editing&&!peopleEditing;tools.hidden=!peopleEditing;
      peopleEdit.hidden=editing;peopleEdit.setAttribute("aria-pressed",String(peopleEditing));
      peopleEdit.textContent=peopleEditing?"完成編輯":"編輯";
      selector.disabled=groupSel.disabled=editing;
    };
    editMode();

    // ---- 圖的資料 ----
    let nodes=[], byId=new Map(), edges=[], focus=null, popNode=null, alpha=1, hubColor="#d9894a";
    let scale=1, ox=0, oy=0;
    const rand=seed=>{let x=0;for(const ch of String(seed))x=(x*31+ch.charCodeAt(0))|0;return ()=>((x=(x*1103515245+12345)|0)>>>16&32767)/32767};
    function build() {
      const f=new FormData(filters), industry=f.get("industry"), rel=f.get("rel"), event=selector.value, by=editing?"event":(f.get("group")||"industry");
      hubColor=groupKinds[by][1];
      const ids=event&&!editing?initial(event):null;
      const query=search.querySelector("input").value.trim();
      const shown=cards.filter(c=>(!industry||indsOf(c).includes(industry))&&(!rel||info(c).relationships?.includes(rel))&&(!ids||ids.has(c.id))&&(!(editing||peopleEditing)||!query||includes([name(c),...orgsOf(c).flatMap(o=>[orgLabel(o),o.title])].join(" "),query)));
      const groups=new Map();
      const add=(key,label,c)=>{if(!groups.has(key))groups.set(key,{key,label,people:[]});groups.get(key).people.push(c)};
      if(editing){const p=get("events",event);groups.set("ev:"+event,{key:"ev:"+event,label:p?.name||"專案",people:shown.filter(c=>linked.has(c.id))})}
      else if(by==="industry")shown.forEach(c=>indsOf(c).forEach(i=>add("in:"+i,i,c)));
      else if(by==="event")list("events").forEach(r=>{const m=initial(r.id);shown.filter(c=>m.has(c.id)).forEach(c=>add("ev:"+r.id,r.name,c))});
      else shown.forEach(c=>(info(c).relationships||[]).forEach(x=>add("rl:"+x,x,c)));
      const hubs=[...groups.values()].sort((a,b)=>b.people.length-a.people.length||a.label.localeCompare(b.label,"zh-Hant")).slice(0,editing?1:16);
      const old=byId; byId=new Map(); nodes=[]; edges=[];
      const put=n=>{const o=old.get(n.id);if(o){n.x=o.x;n.y=o.y;n.vx=o.vx;n.vy=o.vy;n.pinned=o.pinned}nodes.push(n);byId.set(n.id,n);return n};
      const me=put({id:"me",kind:"me",r:30,x:0,y:0,vx:0,vy:0,pinned:true,label:editing?"":"你"});
      if(!old.has("me")){me.x=0;me.y=0}
      hubs.forEach((g,i)=>{
        const a=2*Math.PI*i/Math.max(1,hubs.length)-Math.PI/2, d=hubs.length>8?170+(i%2)*55:160;
        put({id:"hub:"+g.key,kind:"hub",r:24,x:Math.cos(a)*d,y:Math.sin(a)*d,vx:0,vy:0,label:g.label,group:g});
        edges.push({a:"me",b:"hub:"+g.key,len:hubs.length>8?170+(i%2)*50:150,k:.18,kind:"spine"});
      });
      const hubOf=new Map();hubs.forEach(g=>g.people.forEach(c=>{if(!hubOf.has(c.id))hubOf.set(c.id,[]);hubOf.get(c.id).push("hub:"+g.key)}));
      shown.forEach((c,i)=>{
        const hs=hubOf.get(c.id)||[], home=byId.get(hs[0])||me, r=rand(c.id);
        const a=r()*Math.PI*2, d=home===me?110+r()*60:40+r()*20;
        put({id:c.id,kind:"dot",r:4.6,x:home.x+Math.cos(a)*d,y:home.y+Math.sin(a)*d,vx:0,vy:0,label:name(c),c,tone:dotTones[bubbleKinds[bubbleKind(c)]?.[1]||"neutral"]});
        if(hs.length)hs.forEach(h=>edges.push({a:h,b:c.id,len:46,k:.25,kind:"leaf"}));
        else edges.push({a:"me",b:c.id,len:120,k:.05,kind:"loose"});
      });
      if(!editing){
        for(const r of connections())if(byId.has(r.contactId)&&byId.has(r.peerId))edges.push({a:r.contactId,b:r.peerId,len:90,k:.02,kind:"rel",color:lineKinds[r.relation][1]});
        shown.forEach(c=>{const intro=info(c).introducer;if(intro&&intro!==c.id&&byId.has(intro))edges.push({a:intro,b:c.id,len:90,k:.02,kind:"intro"})});
      }
      edges.forEach(e=>{e.na=byId.get(e.a);e.nb=byId.get(e.b)});
      if(focus&&!byId.has(focus.id))focus=null; else if(focus)focus=byId.get(focus.id);
      if(popNode&&!byId.has(popNode.id))hidePop();
      if(!old.size){alpha=1;for(let i=0;i<260;i++)tick();alpha=.08;fitView()}else alpha=Math.max(alpha,.5);
      const word={industry:"個產業",event:"個專案／活動",rel:"種關係"}[by];
      $("#crmGraphLabel").textContent=editing?`已連線 ${linked.size} 位・點圓點加入或移出專案`:`共 ${shown.length} 位、${hubs.length} ${word}・拖曳圓圈會帶著人脈一起移動，雙指可縮放`;
      listLinks();
    }
    function listLinks() {
      const box=$("#crmGraphLinks");
      if(editing){box.innerHTML="";return}
      if(focus?.kind==="hub"){box.innerHTML=`<strong class="net-list-title">${esc(focus.label)}・${focus.group.people.length} 位</strong>`+focus.group.people.map(link).join("");return}
      box.innerHTML=edges.filter(e=>e.kind==="intro").map(e=>button(name(e.na.c)+" 介紹 "+name(e.nb.c),"person:"+e.na.c.id)).join("");
    }

    // ---- 物理模擬 ----
    function tick() {
      const n=nodes.length, charge={me:420,hub:520,dot:30};
      for(let i=0;i<n;i++){const p=nodes[i];for(let j=i+1;j<n;j++){const q=nodes[j];
        let dx=p.x-q.x, dy=p.y-q.y, d2=dx*dx+dy*dy;
        if(d2>360000)continue; if(d2<1){dx=Math.random()-.5;dy=Math.random()-.5;d2=1}
        const f=(charge[p.kind]+charge[q.kind])*alpha/d2;
        p.vx+=dx*f;p.vy+=dy*f;q.vx-=dx*f;q.vy-=dy*f;
      }}
      for(const e of edges){const p=e.na,q=e.nb;const dx=q.x-p.x,dy=q.y-p.y,d=Math.sqrt(dx*dx+dy*dy)||1;
        const f=(d-e.len)/d*e.k*alpha, wp=p.kind==="dot"?.7:p.kind==="hub"?.45:.2, wq=q.kind==="dot"?.7:q.kind==="hub"?.45:.2;
        p.vx+=dx*f*wp;p.vy+=dy*f*wp;q.vx-=dx*f*wq;q.vy-=dy*f*wq;
      }
      for(const p of nodes){
        if(p.pinned||p===drag?.n){p.vx=p.vy=0;continue}
        p.vx-=p.x*.005*alpha;p.vy-=p.y*.005*alpha;
        p.vx*=.58;p.vy*=.58;
        const sp=Math.hypot(p.vx,p.vy);if(sp>30){p.vx*=30/sp;p.vy*=30/sp}
        p.x+=p.vx;p.y+=p.vy;
      }
      alpha*=drag?.n?1:.985;if(drag?.n)alpha=Math.max(alpha,.3);
    }

    function fitView() {
      if(!W||!H||!nodes.length)return;
      let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
      for(const p of nodes){x0=Math.min(x0,p.x-p.r);y0=Math.min(y0,p.y-p.r);x1=Math.max(x1,p.x+p.r+(p.kind==="dot"?8:20));x0=Math.min(x0,p.x-p.r-(p.kind==="dot"?0:20));y1=Math.max(y1,p.y+p.r+22)}
      const top=stage.classList.contains("net-full")?90:16;
      scale=Math.max(.55,Math.min(1.4,(W-24)/(x1-x0),(H-top-24)/(y1-y0)));
      ox=-(x0+x1)/2*scale;oy=-(y0+y1)/2*scale+(top-16)/2;
    }
    // ---- 繪圖 ----
    let W=0,H=0;
    const fit=()=>{const dpr=devicePixelRatio||1;W=stage.clientWidth;H=stage.clientHeight;canvas.width=Math.round(W*dpr);canvas.height=Math.round(H*dpr)};
    const toScreen=p=>({x:W/2+ox+p.x*scale,y:H/2+oy+p.y*scale});
    const related=nd=>{
      if(!focus)return true;
      if(nd===focus||nd.kind==="me")return true;
      if(focus.kind==="hub")return nd.kind==="dot"&&focus.group.people.some(c=>c.id===nd.id);
      return edges.some(e=>(e.na===focus&&e.nb===nd)||(e.nb===focus&&e.na===nd));
    };
    function render(t) {
      const dpr=devicePixelRatio||1;
      ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,W,H);
      ctx.setTransform(dpr*scale,0,0,dpr*scale,dpr*(W/2+ox),dpr*(H/2+oy));
      const px=1/scale;
      for(const e of edges){
        const on=!focus||e.na===focus||e.nb===focus;
        ctx.globalAlpha=focus?(on?.9:.08):1;
        ctx.setLineDash(e.kind==="intro"?[2*px,4*px]:e.kind==="loose"?[5*px,5*px]:[]);
        ctx.strokeStyle=e.kind==="rel"?e.color:e.kind==="spine"?"rgba(214,220,230,.42)":"rgba(214,220,230,.28)";
        ctx.lineWidth=(e.kind==="rel"?2.2:e.kind==="spine"?1.3:1)*px;
        ctx.beginPath();ctx.moveTo(e.na.x,e.na.y);ctx.lineTo(e.nb.x,e.nb.y);ctx.stroke();
      }
      ctx.setLineDash([]);
      const showNames=scale>=1.5||nodes.length<=14;
      for(const p of nodes){
        if(p.kind!=="dot")continue;
        const on=related(p);ctx.globalAlpha=on?1:.18;
        ctx.beginPath();ctx.arc(p.x,p.y,p.r,0,Math.PI*2);ctx.fillStyle=p.tone;ctx.shadowColor=p.tone;ctx.shadowBlur=8*scale*dpr/2;ctx.fill();ctx.shadowBlur=0;
        const sel=picked.includes(p.id)||(editing&&linked.has(p.id))||popNode===p;
        if(sel){ctx.lineWidth=2*px;ctx.strokeStyle=editing&&linked.has(p.id)&&!picked.includes(p.id)?hubColor:"#fff";ctx.beginPath();ctx.arc(p.x,p.y,p.r+4*px,0,Math.PI*2);ctx.stroke()}
        if(showNames||sel||(focus&&on&&focus!==p&&focus.kind==="hub")||focus===p){
          ctx.font=`500 ${11*px}px system-ui,-apple-system,"PingFang TC",sans-serif`;ctx.fillStyle="rgba(235,238,243,.88)";ctx.textAlign="left";ctx.textBaseline="middle";
          ctx.fillText(p.label,p.x+p.r+4*px,p.y);
        }
      }
      for(const p of nodes){
        if(p.kind==="dot")continue;
        ctx.globalAlpha=related(p)?1:.25;
        const ring=p.kind==="me"?"#d7dbe2":hubColor;
        const g=ctx.createRadialGradient(p.x,p.y-p.r*.4,p.r*.1,p.x,p.y,p.r);
        g.addColorStop(0,p.kind==="me"?"#2a3038":"#2b2622");g.addColorStop(1,p.kind==="me"?"#14181d":"#16130f");
        ctx.shadowColor=ring;ctx.shadowBlur=(p===focus?22:12)*Math.min(scale,1.5)*dpr/2;
        ctx.beginPath();ctx.arc(p.x,p.y,p.r,0,Math.PI*2);ctx.fillStyle=g;ctx.fill();ctx.shadowBlur=0;
        ctx.lineWidth=(p===focus?2.6:1.6)*px;ctx.strokeStyle=ring;ctx.globalAlpha*=.85;ctx.stroke();ctx.globalAlpha=related(p)?1:.25;
        if(p.kind==="me"){
          ctx.strokeStyle="#7fd0c0";ctx.lineWidth=2*px;const a0=t/900;
          ctx.beginPath();ctx.arc(p.x,p.y,p.r+6,a0,a0+Math.PI*1.2);ctx.stroke();
          ctx.strokeStyle="#e9ecf1";ctx.lineWidth=2.2;ctx.lineCap="round";
          ctx.beginPath();ctx.arc(p.x,p.y-6,6.5,0,Math.PI*2);ctx.stroke();
          ctx.beginPath();ctx.arc(p.x,p.y+15,12,Math.PI*1.18,Math.PI*1.82);ctx.stroke();ctx.lineCap="butt";
        }else{
          const ch=[...p.label][0]||"?";
          ctx.font=`700 ${15}px system-ui,-apple-system,"PingFang TC",sans-serif`;ctx.fillStyle=ring;ctx.textAlign="center";ctx.textBaseline="middle";
          ctx.fillText(/[a-z]/i.test(ch)?ch.toUpperCase():ch,p.x,p.y+1);
        }
        if(p.label){
          ctx.font=`600 ${12.5*Math.max(px,.75)}px system-ui,-apple-system,"PingFang TC",sans-serif`;ctx.textAlign="center";ctx.textBaseline="top";
          ctx.lineWidth=3*px;ctx.strokeStyle="rgba(10,12,15,.85)";const ly=p.y+p.r+(p.kind==="me"?9:6)*Math.max(px,.75);
          ctx.strokeText(p.label,p.x,ly);ctx.fillStyle="#eef0f4";ctx.fillText(p.label,p.x,ly);
        }
      }
      ctx.globalAlpha=1;
      if(popNode){const s=toScreen(popNode);pop.style.left=Math.min(W-12,Math.max(12,s.x))+"px";pop.style.top=s.y+"px";pop.classList.toggle("below",s.y<110)}
    }
    let last=0;
    const frame=t=>{
      if(!stage.isConnected)return;
      if(!document.hidden){if(alpha>.004||drag?.n)tick();if(t-last>15){render(t);last=t}}
      requestAnimationFrame(frame);
    };

    // ---- 互動 ----
    const local=e=>{const b=stage.getBoundingClientRect();return {x:e.clientX-b.left,y:e.clientY-b.top}};
    const toWorld=p=>({x:(p.x-W/2-ox)/scale,y:(p.y-H/2-oy)/scale});
    const hit=sp=>{const w=toWorld(sp);let best=null,bd=Infinity;
      for(const p of nodes){const d=Math.hypot(p.x-w.x,p.y-w.y)-p.r;const slop=(p.kind==="dot"?13:6)/scale;if(d<slop&&d<bd){bd=d;best=p}}return best};
    function hidePop(){popNode=null;pop.hidden=true}
    function showPop(p) {
      const c=p.c, o=orgsOf(c)[0];
      pop.innerHTML=`<strong>${esc(name(c))}</strong>${o?`<small>${esc([orgLabel(o),o.title].filter(Boolean).join("・"))}</small>`:""}${button("查看名片","person:"+c.id,"primary")}`;
      popNode=p;pop.hidden=false;
    }
    function tap(p) {
      if(!p||p.kind==="me"){focus=null;hidePop();listLinks();return}
      if(p.kind==="hub"){if(editing)return;hidePop();focus=focus===p?null:p;listLinks();return}
      if(peopleEditing){const id=p.id;picked=picked.includes(id)?picked.filter(k=>k!==id):[...picked.slice(-1),id];refreshTools();return}
      if(editing){if(linked.has(p.id))linked.delete(p.id);else linked.add(p.id);build();return}
      if(popNode===p){hidePop();focus=null}else{focus=p;showPop(p)}
      listLinks();
    }
    const zoomAt=(f,sp={x:W/2,y:H/2})=>{const w=toWorld(sp);scale=Math.min(4,Math.max(.3,scale*f));ox=sp.x-W/2-w.x*scale;oy=sp.y-H/2-w.y*scale};
    const pts=new Map();let drag=null,pinch=null;
    stage.onpointerdown=e=>{
      if(e.target.closest("button,.net-pop"))return;
      e.preventDefault();stage.setPointerCapture(e.pointerId);
      const sp=local(e);pts.set(e.pointerId,sp);
      if(pts.size===2){const [a,b]=[...pts.values()];pinch={d:Math.hypot(a.x-b.x,a.y-b.y)||1,s:scale};if(drag?.n&&!drag.wasPinned)drag.n.pinned=false;drag=null;return}
      const n=hit(sp);drag={n,last:sp,start:sp,moved:false,wasPinned:n?.pinned};
      if(n){n.pinned=true;alpha=Math.max(alpha,.35)}
    };
    stage.onpointermove=e=>{
      if(!pts.has(e.pointerId))return;
      const sp=local(e);pts.set(e.pointerId,sp);
      if(pinch&&pts.size>=2){const [a,b]=[...pts.values()];const d=Math.hypot(a.x-b.x,a.y-b.y)||1;const mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};zoomAt(pinch.s*d/pinch.d/scale,mid);return}
      if(!drag)return;
      if(Math.hypot(sp.x-drag.start.x,sp.y-drag.start.y)>5)drag.moved=true;
      if(drag.n){const w=toWorld(sp);drag.n.x=w.x;drag.n.y=w.y;drag.n.vx=drag.n.vy=0}
      else{ox+=sp.x-drag.last.x;oy+=sp.y-drag.last.y}
      drag.last=sp;
    };
    stage.onpointerup=stage.onpointercancel=e=>{
      pts.delete(e.pointerId);
      if(pinch){if(pts.size<2)pinch=null;return}
      if(!drag)return;
      const d=drag;drag=null;
      if(d.n){if(d.n.kind!=="me")d.n.pinned=false;alpha=Math.max(alpha,.3)}
      if(!d.moved&&e.type==="pointerup")tap(d.n);
    };
    stage.addEventListener("wheel",e=>{e.preventDefault();zoomAt(e.deltaY<0?1.1:.9,local(e))},{passive:false});
    new ResizeObserver(fit).observe(stage);

    // 全螢幕：把圖搬到最上層，離開時放回原位
    const home=document.createComment("graph");
    const setFull=on=>{
      if(on===stage.classList.contains("net-full"))return;
      if(on){stage.replaceWith(home);document.body.append(stage)}else{home.replaceWith(stage)}
      stage.classList.toggle("net-full",on);document.documentElement.classList.toggle("net-lock",on);fit();fitView();
    };
    const fullBtn=$("#graphFull");fullBtn.onclick=()=>{const on=!stage.classList.contains("net-full");setFull(on);fullBtn.setAttribute("aria-label",on?"離開全螢幕":"全螢幕");fullBtn.title=fullBtn.getAttribute("aria-label")};
    stage.querySelector(".net-close").onclick=()=>{setFull(false);fullBtn.setAttribute("aria-label","全螢幕");fullBtn.title="全螢幕"};
    pop.onclick=e=>{if(e.target.closest("[data-crm]"))setFull(false)};

    filters.onchange=()=>{try{if(!editing){graphGroupBy=groupSel.value;localStorage.setItem("cardbox.graphBy",graphGroupBy)}}catch(e){}focus=null;hidePop();editMode();build()};
    search.oninput=()=>build();
    peopleEdit.onclick=()=>{peopleEditing=!peopleEditing;picked=[];hidePop();focus=null;search.querySelector("input").value="";editMode();refreshTools();build()};
    $("#graphClear").onclick=()=>{picked=[];refreshTools()};
    bubbleSave.onclick=async()=>{
      const c=person(picked[0]);if(!c||picked.length!==1)return;
      bubbleSave.disabled=true;
      try{await updateContact(c,{bubble:bubbleSelect.value});build();toast("已更新圓點顏色")}catch(err){toast(err.message)}finally{refreshTools()}
    };
    const saveLine=async removing=>{
      const [a,b]=picked;if(!person(a)||!person(b))return;
      const existing=connection(a,b);
      lineSave.disabled=lineDelete.disabled=true;
      try{
        if(removing){if(existing)await remove(existing)}
        else{const [contactId,peerId]=pair(a,b);await save([{type:"members",id:existing?.id||connectionId(a,b),contactId,peerId,relation:lineSelect.value}])}
        build();toast(removing?"已移除關係線":"已儲存關係線");
      }catch(err){toast(err.message)}finally{lineDelete.disabled=false;refreshTools()}
    };
    lineSave.onclick=()=>saveLine(false);lineDelete.onclick=()=>saveLine(true);
    $("#sheet [data-crm=graph-new]").onclick=graphProject;
    edit.onclick=()=>graph(selector.value,true);
    cancel.onclick=()=>graph(selector.value);
    saveButton.onclick=async()=>{
      const key=selector.value;
      if(get("events",key)?.deleted){toast("專案或活動已移除");return}
      saveButton.disabled=true;
      try{
        const rows=[...Array.from(linked).filter(id=>!original.has(id)&&person(id)).map(id=>memberRecord(key,id)),...members(key).filter(r=>original.has(r.contactId)&&!linked.has(r.contactId)).map(r=>({type:r.type,id:r.id,deleted:true}))];
        for(let i=0;i<rows.length;i+=200)await save(rows.slice(i,i+200));
        graph(key);toast("已儲存連線");
      }catch(err){toast(err.message);saveButton.disabled=false}
    };
    for(const [action,handler] of [["in",()=>zoomAt(1.25)],["out",()=>zoomAt(.8)],["reset",()=>{const me=byId.get("me");if(me){me.x=me.y=0}fitView()}]])
      stage.querySelector("[data-crm=graph-"+action+"]").onclick=handler;
    fit();build();requestAnimationFrame(frame);
  }
  function duplicateReasons(a,b) {
    const reasons=[];
    const phone=c=>String(c.phone||"").replace(/\D/g,"").replace(/^886(?=9\d{8}$)/,"0");
    if(phone(a).length>=7&&phone(a)===phone(b))reasons.push("相同電話");
    if(norm(a.email)&&norm(a.email)===norm(b.email))reasons.push("相同 Email");
    if(norm(a.lineId)&&norm(a.lineId)===norm(b.lineId))reasons.push("相同 LINE ID");
    const names=c=>[c.name,c.nameEn].filter(Boolean).map(norm);
    const firms=c=>orgsOf(c).flatMap(o=>[o.name,o.nameEn]).filter(Boolean).map(norm);
    if(names(a).some(v=>names(b).includes(v))&&firms(a).some(v=>firms(b).includes(v)))reasons.push("相同姓名及公司");
    return reasons;
  }
  function duplicateCandidates(entry) {
    return cards.filter(c=>c.id!==entry.id).map(contact=>({contact,reasons:duplicateReasons(entry,contact)})).filter(r=>r.reasons.length);
  }
  function duplicateRows(candidates, actions=()=> "") {
    return candidates.map(({contact,reasons})=>row(name(contact),[orgLabel(orgsOf(contact)[0]||{}),reasons.join("、")].filter(Boolean).join("・"),actions(contact))).join("");
  }
  function duplicateWarning(candidates) {
    return `<strong>疑似重複人脈</strong><div class="crm-body">${duplicateRows(candidates)}</div><div class="crm-actions"><button class="btn" type="button" data-return-edit>返回修改</button><button class="btn primary" type="button" data-continue-add>繼續新增</button></div>`;
  }
  function reviewDuplicates(entry) {
    panel("疑似重複人脈",duplicateRows(duplicateCandidates(entry),contact=>link(contact)+button("檢視合併","merge:"+entry.id+"~"+contact.id))||blank("目前無相符人脈"));
  }
  function mergeForm(first,second) {
    if(!first||!second)return;
    form("確認合併人脈",row(name(first)+" ／ "+name(second),duplicateReasons(first,second).join("、"))
      +row("合併內容","合併照片、備註、標籤、互動、活動及待辦。若主要資料有不同值，原值將保留在合併備註。")
      +select("keep","保留哪張作為主要名片",[[first.id,name(first)+"・"+[first.phone,first.email,orgLabel(orgsOf(first)[0]||{})].filter(Boolean).join("・")],[second.id,name(second)+"・"+[second.phone,second.email,orgLabel(orgsOf(second)[0]||{})].filter(Boolean).join("・")]],first.id,null)
      +check("confirm","確認合併這兩張名片"),
      async d=>{if(!d.confirm)throw Error("請勾選確認");const keep=d.keep===first.id?first:second;await mergeContacts(keep,keep===first?second:first);openPerson(keep.id);toast("已合併人脈")},()=>reviewDuplicates(first));
  }
  const distinctObjects = rows => [...new Map(rows.map(r=>[JSON.stringify(r),r])).values()];
  async function mergeContacts(a,b) {
    await ready;
    const ax=info(a),bx=info(b),crm={...bx,...ax};
    Object.keys(contactFields).forEach(k=>{
      if(!ax[k])crm[k]=bx[k]||ax[k]||"";
      if(k in tagFields)crm[k]=unique([...(ax[k]||[]),...(bx[k]||[])]);
    });
    if([a.id,b.id].includes(crm.introducer))crm.introducer="";
    const photos=unique([...photoKeys(a),...photoKeys(b)]);
    const orgs=distinctObjects([...orgsOf(a),...orgsOf(b)]);
    const notes=unique([a.notes,b.notes,...[["name","姓名"],["nameEn","英文姓名"],["phone","電話"],["email","Email"],["lineId","LINE ID"],["metAt","認識場合"],["metDate","認識日期"],["birthday","生日"]].map(([k,label])=>a[k]&&b[k]&&a[k]!==b[k]?label+" "+b[k]:""),
      ...Object.entries(contactFields).map(([k,label])=>!(k in tagFields)&&ax[k]&&bx[k]&&ax[k]!==bx[k]&&typeof bx[k]==="string"?label+" "+(k==="introducer"?name(person(bx[k])):bx[k]):"")]);
    const merged={...b,...a,crm,notes:notes.join("\n"),orgs,photoIds:photos,hasPhoto:photos.length>0,industries:unique([...indsOf(a),...indsOf(b)]),
      skills:unique([...(a.skills||[]),...(b.skills||[])]),socials:distinctObjects([...(a.socials||[]),...(b.socials||[])]),updatedAt:Date.now()};
    for(const k of ["name","nameEn","phone","email","lineId","metDate","metAt","birthday","thumb","avatar","company","companyEn","title"])if(!merged[k]&&b[k])merged[k]=b[k];
    const changed=[merged,...cards.filter(c=>c.id!==a.id&&c.id!==b.id&&info(c).introducer===b.id).map(c=>({...c,crm:{...info(c),introducer:a.id}}))];
    const rows=["interactions","tasks","history"].flatMap(type=>byContact(type,b.id).map(r=>({...r,contactId:a.id})));
    for(const r of byContact("members",b.id).filter(r=>r.eventId)){
      const existing=memberRecord(r.eventId,a.id,r.isNew);
      rows.push({...existing,isNew:Boolean(existing.isNew||r.isNew)},{type:"members",id:r.id,deleted:true});
    }
    for(const r of connections().filter(r=>r.contactId===b.id||r.peerId===b.id)){
      const peer=r.contactId===b.id?r.peerId:r.contactId;
      if(peer!==a.id&&!connection(a.id,peer)){
        const [contactId,peerId]=pair(a.id,peer);
        rows.push({...r,id:connectionId(a.id,peer),contactId,peerId});
      }
      rows.push({type:r.type,id:r.id,deleted:true});
    }
    if(b.avatar&&b.avatar!==a.avatar&&a.avatar){
      const backupPhoto=id();
      await photoPut(backupPhoto,await fromDataURL(b.avatar));
      merged.photoIds.push(backupPhoto);merged.hasPhoto=true;
    }
    if(cloud){
      if(rows.length+changed.length+1>500)throw Error("關聯資料超過一次合併上限");
      const uid=cloud.uid, batch=F.writeBatch(fs);
      if(uid!==account)throw Error("帳號已切換");
      changed.forEach(c=>batch.set(cref("cards",c.id),strip(c)));
      rows.forEach(r=>batch.set(cref(r.type,r.id),r));
      batch.delete(cref("cards",b.id));
      bg(batch.commit());
      await writeLocal(uid,rows);
      cloudCards=cloudCards.filter(c=>c.id!==b.id).map(c=>changed.find(p=>p.id===c.id)||c);
    }else await tx(["cards","crm"],"readwrite",t=>{
      const cs=t.objectStore("cards"), rs=t.objectStore("crm");
      changed.forEach(c=>cs.put(c));cs.delete(b.id);rows.forEach(r=>rs.put(r,storeKey("",r)));
    });
    rows.forEach(r=>records.set(keyOf(r),r));
    await reload();
  }
  const escapeFile = v => String(v||"").replace(/\\/g,"\\\\").replace(/\r?\n/g,"\\n").replace(/;/g,"\\;").replace(/,/g,"\\,");
  function fold(line) {
    const encoder=new TextEncoder();
    let out="",len=0;
    for(const c of line){
      const n=encoder.encode(c).length;
      if(len+n>75){out+="\r\n ";len=1}
      out+=c;len+=n;
    }
    return out;
  }
  function download(filename,text,type) {
    const url=URL.createObjectURL(text instanceof Blob?text:new Blob([text],{type}));
    const a=document.createElement("a");a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),5000);
  }
  function ics(rows) {
    const dated=rows.filter(r=>r.date);
    if(!dated.length){toast("目前沒有設定日期的待辦");return}
    const stamp=new Date().toISOString().replace(/[-:]|\.\d{3}/g,"");
    const lines=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//CardBox//Personal CRM//ZH","CALSCALE:GREGORIAN"];
    for(const r of dated){
      lines.push("BEGIN:VEVENT","UID:"+escapeFile(r.id)+"@cardbox","DTSTAMP:"+stamp,
        "DTSTART;VALUE=DATE:"+r.date.replaceAll("-",""),"DTEND;VALUE=DATE:"+addDays(r.date,1).replaceAll("-",""),
        "SUMMARY:"+escapeFile(r.text),"DESCRIPTION:"+escapeFile([name(person(r.contactId)),r.status,r.description].filter(Boolean).join("・")),"END:VEVENT");
    }
    lines.push("END:VCALENDAR");
    download("CardBox-"+now()+".ics",lines.map(fold).join("\r\n")+"\r\n","text/calendar;charset=utf-8");
  }
  function reset(month=false) {
    filters=month?{month:true}:{};
    sort="added";
    filter="全部";query="";$("#q").value="";
    closeSheet();render();
  }
  async function eventDelete(key) {
    const e=get("events",key);
    if(!e||!confirm("刪除活動及其暫存照片？關聯人脈仍保留。"))return;
    const related=[...list("members",r=>r.eventId===key),...list("drafts",r=>r.eventId===key)];
    const rows=[e,...related,...related.filter(r=>r.attachment).map(r=>({type:"attachments",id:r.attachment}))].map(r=>({type:r.type,id:r.id,deleted:true}));
    for(let i=0;i<rows.length;i+=200)await save(rows.slice(i,i+200));
    events();
  }
  // 常用電話：公司客服、公家機關等不是「人」的電話。存在 labels 集合（field=__phone），雲端同步與備份沿用既有機制。
  const PHONE="__phone";
  const phoneCats=["客服","銀行・保險","政府機關","醫療","生活服務","交通","其他"];
  const phoneEntries=()=>list("labels",r=>r.field===PHONE);
  const phoneIcon=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z"/></svg>`;
  const pinIcon=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>`;
  function telHref(n) {
    const [main,ext]=String(n||"").split(/\s*(?:轉|分機|ext\.?|#|x)\s*/i);
    const clean=s=>String(s||"").replace(/[^\d+*]/g,"");
    return "tel:"+clean(main)+(clean(ext)?","+clean(ext):"");
  }
  const callLink=(label,number)=>`<a class="pb-call" href="${esc(telHref(number))}">${phoneIcon}<span>${esc(label||"電話")}</span><b>${esc(number)}</b></a>`;
  function phoneHay(r) {
    return [r.name,r.category,r.address,r.note,r.url,...(r.numbers||[]).flatMap(n=>[n.label,n.number,String(n.number).replace(/\D/g,"")])].join(" ");
  }
  function phoneCard(r) {
    const site=r.url?`<a class="pb-site" href="${esc(/^https?:/i.test(r.url)?r.url:"https://"+r.url)}" target="_blank" rel="noopener">${esc(r.url.replace(/^https?:\/\//i,""))}</a>`:"";
    return `<article class="crm-row pb-row"><div class="pb-head"><strong>${esc(r.name)}</strong>${button("編輯","phone-edit:"+r.id,"pb-edit")}</div>`
      +`<div class="pb-nums">${(r.numbers||[]).map(n=>callLink(n.label,n.number)).join("")}</div>`
      +(r.address?`<a class="pb-addr" href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(r.address)}" target="_blank" rel="noopener">${pinIcon}<span>${esc(r.address)}</span><b>地圖</b></a>`:"")
      +(r.note?`<div class="crm-text">${esc(r.note)}</div>`:"")+site+`</article>`;
  }
  function phoneList(q="") {
    q=q.trim();
    const hit=r=>!q||includes(phoneHay(r),q)||includes(phoneHay(r).replace(/\D/g,""),q.replace(/\D/g,"")||"\0");
    const rows=phoneEntries().filter(hit).sort((a,b)=>a.name.localeCompare(b.name,"zh-Hant"));
    const order=unique([...phoneCats,...rows.map(r=>r.category||"其他")]);
    let html=order.map(cat=>{
      const group=rows.filter(r=>(r.category||"其他")===cat);
      return group.length?`<h3 class="pb-cat">${esc(cat)}・${group.length}</h3>`+group.map(phoneCard).join(""):"";
    }).join("");
    if(q){
      const ppl=cards.filter(c=>c.phone&&[name(c),c.nameEn,c.phone,c.phone.replace(/\D/g,""),...orgsOf(c).flatMap(o=>[o.name,o.nameEn])].some(v=>v&&includes(v,q)));
      if(ppl.length)html+=`<h3 class="pb-cat">人脈中的電話・${ppl.length}</h3>`+ppl.map(c=>`<article class="crm-row pb-row"><div class="pb-head"><strong>${esc(name(c))}</strong>${button("查看","person:"+c.id,"pb-edit")}</div><div class="pb-nums">${callLink(orgLabel(orgsOf(c)[0]||{})||"手機",c.phone)}</div></article>`).join("");
    }
    return html||blank(q?"找不到符合的電話":"還沒有常用電話。按「新增電話」把客服專線、公家機關電話存起來，之後在這裡一按就能撥出。");
  }
  function phonebook(q="") {
    pagePanel("phonebook","常用電話",`<div class="pb-top"><input id="pbQ" type="search" placeholder="搜尋名稱、分類、號碼或地址" value="${esc(q)}" aria-label="搜尋常用電話">${button("新增電話","phone-new","primary")}</div><button type="button" class="btn pb-import" data-crm="phone-import">從網路資料匯入（貼上文字或截圖）</button><div id="pbList" class="crm-panel">${phoneList(q)}</div>`);
    const box=$("#pbQ");
    box.oninput=()=>{$("#pbList").innerHTML=phoneList(box.value)};
  }
  function phoneForm(r={}) {
    const nums=[...(r.numbers||[]),{label:"",number:""}];
    const numRow=(n,i)=>`<div class="pb-numrow">${input("nl"+i,"號碼名稱",n.label,"text",'placeholder="例：客服專線"')}${input("nn"+i,"電話號碼",n.number,"tel",'placeholder="例：0800-009-888"')}</div>`;
    const cats=unique([...phoneCats,...phoneEntries().map(x=>x.category)]);
    form(r.id?"編輯電話":"新增電話",
      input("name","名稱",r.name,"text",'required placeholder="例：富邦人壽"')
      +field("分類",`<input name="category" list="pbCats" value="${esc(r.category||"客服")}"><datalist id="pbCats">${cats.map(c=>`<option value="${esc(c)}">`).join("")}</datalist>`)
      +`<div id="pbNums" class="pb-numbox">${nums.map(numRow).join("")}</div><button type="button" class="btn" id="pbAddNum">再加一組號碼</button>`
      +input("address","地址",r.address,"text",'placeholder="例：台北市大安區敦化南路一段108號" autocomplete="street-address"')
      +area("note","備註（服務時間、要按幾號、保單號碼放哪等）",r.note)
      +input("url","網站",r.url,"url",'placeholder="https://"')
      +(r.id?`<div class="crm-actions">${button("刪除這筆電話","phone-del:"+r.id,"danger")}</div>`:""),
      async d=>{
        const name=String(d.name||"").trim();
        if(!name)throw Error("請輸入名稱");
        const numbers=Object.keys(d).filter(k=>/^nn\d+$/.test(k)).sort((a,b)=>a.slice(2)-b.slice(2)).map(k=>({label:String(d["nl"+k.slice(2)]||"").trim(),number:String(d[k]||"").trim()})).filter(n=>n.number);
        if(!numbers.length&&!String(d.address||"").trim())throw Error("請至少輸入電話號碼或地址");
        await save([{...r,type:"labels",field:PHONE,label:name,name,category:String(d.category||"").trim()||"其他",numbers,address:String(d.address||"").trim(),note:String(d.note||"").trim(),url:String(d.url||"").trim()}]);
        toast("已儲存");phonebook();
      },()=>phonebook());
    let n=nums.length;
    $("#pbAddNum").onclick=()=>{$("#pbNums").insertAdjacentHTML("beforeend",numRow({label:"",number:""},n++));$("#pbNums .pb-numrow:last-child input").focus()};
  }
  // 從網路資料匯入：貼上網頁文字或截圖，AI 整理成常用電話（機構）或人脈名片（個人）
  let importResult=null;
  function phoneImport() {
    importResult=null;
    const canPaste=!!navigator.clipboard?.readText;
    panel("從網路資料匯入",`<p class="hint">在網頁、Google 地圖上查到的資料，把整段文字複製貼在下面，或直接選截圖，AI 會幫你整理成電話、地址。一次貼好幾家也可以。</p>
      <textarea id="piText" rows="7" placeholder="例：富邦人壽 客服專線 0800-009-888，地址：台北市大安區敦化南路一段108號…"></textarea>
      <div class="crm-actions">${canPaste?`<button type="button" class="btn" id="piPaste">貼上剛複製的內容</button>`:""}<span class="btn filebtn">選擇截圖<input type="file" id="piShots" accept="image/*" multiple aria-label="選擇截圖"></span><span class="hint" id="piShotN"></span></div>
      <div class="crm-actions"><button type="button" class="btn primary" id="piGo">開始整理</button>${button("返回","phonebook")}</div>
      <div id="piOut" class="crm-panel"></div>`);
    let shots=[];
    if(canPaste)$("#piPaste").onclick=async()=>{try{const t=await navigator.clipboard.readText();if(t){const box=$("#piText");box.value=(box.value?box.value+"\n":"")+t}else toast("剪貼簿是空的")}catch(e){toast("無法讀取剪貼簿，請長按輸入框選「貼上」")}};
    $("#piShots").onchange=e=>{shots=[...e.target.files].slice(0,4);$("#piShotN").textContent=shots.length?`已選 ${shots.length} 張截圖`:""};
    $("#piGo").onclick=async()=>{
      const text=$("#piText").value.trim(), go=$("#piGo"), out=$("#piOut");
      if(!text&&!shots.length)return toast("請先貼上文字或選擇截圖");
      if(!shots.length&&/^(https?:\/\/\S+\s*)+$/i.test(text))return toast("只有網址沒辦法讀到網頁內容，請複製網頁上的文字，或改用截圖");
      go.disabled=true;go.textContent="整理中…";out.innerHTML=blank("AI 整理中，約 5 到 15 秒…");
      try{importResult=await readWebInfo(text,shots);showImport();out.scrollIntoView({behavior:"smooth",block:"start"})}
      catch(e){out.innerHTML=blank(e?.code==="ai-off"?"AI 整理需要網路，請確認連線後再試一次":"整理失敗："+(e?.message||e))}
      finally{go.disabled=false;go.textContent="重新整理"}
    };
  }
  const sameName=(a,b)=>norm(a).replace(/\s/g,"")===norm(b).replace(/\s/g,"");
  function cleanPlace(p) {
    const numbers=(Array.isArray(p.numbers)?p.numbers:[]).map(n=>({label:String(n?.label||"").trim(),number:String(n?.number||"").trim()})).filter(n=>n.number);
    return {name:String(p.name||"").trim(),category:String(p.category||"").trim()||"其他",numbers,address:String(p.address||"").trim(),url:String(p.url||"").trim(),note:String(p.note||"").trim()};
  }
  function showImport() {
    const places=importResult.places.map(cleanPlace).filter(p=>p.name&&(p.numbers.length||p.address));
    const ppl=importResult.people.filter(p=>p&&(p.name||p.nameEn));
    importResult.clean=places;
    const placeHtml=places.map((p,i)=>{
      const dup=phoneEntries().find(r=>sameName(r.name,p.name));
      return `<label class="crm-row pi-row"><input type="checkbox" data-pi="${i}" checked><div><strong>${esc(p.name)}</strong> <span class="hint">${esc(p.category)}${dup?"・已存在，會合併進去":""}</span>`
        +p.numbers.map(n=>`<div class="crm-text">${esc((n.label?n.label+"：":"")+n.number)}</div>`).join("")
        +(p.address?`<div class="crm-text">${esc(p.address)}</div>`:"")+(p.note?`<div class="hint">${esc(p.note)}</div>`:"")+`</div></label>`;
    }).join("");
    const pplHtml=ppl.map((p,i)=>row(p.name||p.nameEn,[(p.orgs||[]).map(o=>[o?.name,o?.title].filter(Boolean).join(" ")).join("、"),p.phone,p.email].filter(Boolean).join("\n"),`<button type="button" class="btn" data-pi-person="${i}">建立人脈名片</button>`)).join("");
    $("#piOut").innerHTML=(places.length?`<h3 class="pb-cat">機構電話・${places.length}</h3>${placeHtml}<button type="button" class="btn primary" id="piAdd">加入常用電話</button>`:"")
      +(ppl.length?`<h3 class="pb-cat">個人・${ppl.length}</h3>${pplHtml}`:"")
      ||blank("沒有找到電話或地址。可以多複製一些內容，或改用截圖再試一次。");
    $("#piOut").querySelectorAll("[data-pi-person]").forEach(b=>b.onclick=()=>{
      const p=ppl[+b.dataset.piPerson], arr=v=>Array.isArray(v)?v:[];
      showForm(null,null,{name:String(p.name||""),nameEn:String(p.nameEn||""),orgs:arr(p.orgs).filter(o=>o&&(o.name||o.nameEn)).map(o=>({name:String(o.name||""),nameEn:String(o.nameEn||""),title:String(o.title||"")})),phone:String(p.phone||""),email:String(p.email||""),lineId:String(p.lineId||""),socials:arr(p.socials).filter(s=>s&&s.handle).map(s=>({platform:String(s.platform||"其他"),handle:String(s.handle)})),skills:arr(p.skills).map(String),notes:String(p.notes||"")});
    });
    const add=$("#piAdd");
    const count=()=>{const n=$("#piOut").querySelectorAll("[data-pi]:checked").length;add.textContent=`加入常用電話（${n} 筆）`;add.disabled=!n};
    if(add){$("#piOut").querySelectorAll("[data-pi]").forEach(c=>c.onchange=count);count();add.onclick=async()=>{
      add.disabled=true;
      try{
        const chosen=[...$("#piOut").querySelectorAll("[data-pi]:checked")].map(c=>places[+c.dataset.pi]);
        const rows=chosen.map(p=>{
          const old=phoneEntries().find(r=>sameName(r.name,p.name));
          if(!old)return {type:"labels",field:PHONE,label:p.name,...p};
          const digits=n=>String(n.number).replace(/\D/g,"");
          const numbers=[...(old.numbers||[]),...p.numbers.filter(n=>!(old.numbers||[]).some(o=>digits(o)===digits(n)))];
          return {...old,numbers,address:old.address||p.address,url:old.url||p.url,note:old.note||p.note};
        });
        await save(rows);toast(`已加入 ${rows.length} 筆`);phonebook();
      }catch(e){toast(e.message||"儲存失敗");add.disabled=false}
    }}
  }
  async function act(action) {
    const sep=action.indexOf(":"), verb=sep<0?action:action.slice(0,sep), value=sep<0?"":action.slice(sep+1);
    const [a,b]=value.split("~"), c=person(a);
    const back=b?()=>openPerson(a):taskPage, task=()=>get("tasks",b||a);
    switch(verb){
      case "clear":setTab("");closeSheet();return reset();
      case "month":return reset(true);
      case "filters":return openFilters();
      case "person":return openPerson(a);
      case "card-favorite":if(c)await updateContact(c,{favorite:!info(c).favorite});return;
      case "favorite":case "pinned":if(c)return showDetail(await updateContact(c,{[verb]:!info(c)[verb],...(verb==="pinned"&&!info(c).pinned?{favorite:true}:{})}));return;
      case "reminders":return reminders();
      case "interaction-new":if(c)return interactionForm(c);return;
      case "interaction-edit":case "interaction-del":{
        const r=get("interactions",a), p=person(r?.contactId);
        if(!r||!p)return;
        if(verb==="interaction-edit")return interactionForm(p,r);
        if(confirm("確定刪除互動及附件？")){
          await save([{type:r.type,id:r.id,deleted:true},...(r.attachments||[]).flatMap(discardAttachment)]);openPerson(p.id);
        }
        return;
      }
      case "tasks":return taskPage();
      case "task-new":return taskForm({contactId:a},c?()=>openPerson(a):taskPage);
      case "task-edit":if(task())return taskForm(task(),back);return;
      case "task-done":if(task()){await save([{...task(),status:"已完成"}]);back()}return;
      case "task-del":if(task()&&confirm("確定刪除這筆待辦？")){await remove(task());back()}return;
      case "ics":if(task())return ics([task()]);return;
      case "ics-all":return ics(activeTasks());
      case "ics-reminder":if(c)return ics([{id:"reminder_"+c.id,contactId:c.id,date:reminder(c).due,text:"聯繫 "+name(c)}]);return;
      case "ics-interaction":{
        const r=get("interactions",a);if(r&&!r.deleted)return ics([{...r,text:"會面・"+name(person(r.contactId)),description:r.text}]);return;
      }
      case "events":return events();
      case "event":return eventPage(a);
      case "meeting":return eventPage(a,true);
      case "event-new":return eventForm();
      case "event-edit":return eventForm(get("events",a));
      case "event-del":return eventDelete(a);
      case "event-contact":return showForm(null,null,eventPrefill(get("events",a)),{eventId:a});
      case "event-memo":return showMemo(get("events",a));
      case "event-scan":return openCardScanner(async blob=>{try{await stash(a,blob);if($("#crmDraftPhotos"))eventPage(a,true);toast("已暫存名片")}catch(err){toast(err.message)}},"已暫存掃描照片").catch(()=>toast("掃描器無法開啟，可使用暫存名片照片"));
      case "member-del":{
        const r=get("members",a);if(r&&confirm("將這位人脈移出活動？")){await remove(r);eventPage(r.eventId)}return;
      }
      case "draft":case "draft-link":{
        const r=get("drafts",a), e=get("events",r?.eventId), f=get("attachments",r?.attachment);
        if(r&&e&&f?.data&&verb==="draft-link")return linkDraft(r,e,f);
        if(r&&e&&f?.data)return showForm(null,null,eventPrefill(e),{eventId:e.id,draft:r,photo:await fromDataURL(f.data)});
        return toast("找不到暫存名片照片");
      }
      case "draft-del":{
        const r=get("drafts",a);if(r&&confirm("確定刪除暫存照片？")){await save([{type:r.type,id:r.id,deleted:true},{type:"attachments",id:r.attachment,deleted:true}]);eventPage(r.eventId)}return;
      }
      case "attachment":{
        const r=get("attachments",a);
        if(r&&!r.deleted)download(r.name,await attachmentBlob(r),"application/octet-stream");return;
      }
      case "inbox":return showInbox();
      case "sync":return showMenu();
      case "graph":return graph();
      case "phonebook":return phonebook();
      case "phone-new":return phoneForm();
      case "phone-import":return phoneImport();
      case "phone-edit":{const r=get("labels",a);if(r&&!r.deleted)return phoneForm(r);return phonebook()}
      case "phone-del":{const r=get("labels",a);if(r&&confirm("確定刪除「"+r.name+"」這筆電話？")){await remove(r);toast("已刪除")}return phonebook()}
      case "merge":return mergeForm(c,person(b));
    }
  }
  document.addEventListener("click",e=>{
    const b=e.target.closest("[data-crm]");if(!b)return;
    const action=b.dataset.crm;
    if(action==="back"||action.startsWith("graph-"))return;
    act(action).catch(err=>toast(err.message||"操作失敗"));
  });
  function csvColumns() {
    return [...Object.entries(contactFields).map(([k,label])=>[label,c=>{
      const v=info(c)[k];
      return k==="introducer"?person(v)?name(person(v)):"":Array.isArray(v)?v.join("、"):typeof v==="boolean"?v?"是":"否":v;
    }]),["最後聯繫日期",last],["未完成待辦數",c=>activeTasks().filter(r=>r.contactId===c.id).length]];
  }
  return {openTab:tab=>({events,tasks:taskPage,phonebook,graph})[tab]?.(),connect,migrate,backup,restore,matches,search,compare,home,info,profileFields,profileChanges,rememberProfileLabels,bindProfileFields,lastContactLabel,detail,section,orgHistory,memoPicker,removeContact,finishEventContact,eventPage,eventPrefill,csvColumns,duplicateCandidates,duplicateWarning,reviewDuplicates,button,canCache:()=>!Object.values(filters).some(Boolean)&&sort==="added"};
})();

