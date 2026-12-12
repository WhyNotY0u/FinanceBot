// Synthetic data only. This module is never imported by the production app.
export function previewFixture(day) {
  const shift=(date,n)=>new Date(Date.parse(date+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
  const start=shift(day,-100);
  const tables=Object.fromEntries(['settings','accounts','transactions','entries','plans','schedule','plan_items','calendar','payments','goals','closures','snapshots'].map(key=>[key,[]]));
  tables.settings=[{key:'start',value:JSON.stringify(start)}];
  tables.accounts=[['apartment','Квартира','primary'],['car','Бибика','primary'],['travel','Путешествия','primary'],['reserve','Резерв','reserve'],['food','На каждый день','expense'],['free','Свободные средства','free']].map(([id,name,kind])=>({id,name,kind,archived:0,location:'Демонстрационный счёт'}));
  const add=(id,kind,date,entries,note='')=>{
    tables.transactions.push({id,kind,day:date,note,created:date+'T12:00:00Z',reverses:null});
    tables.entries.push(...Object.entries(entries).map(([account,amount])=>({tx:id,account,amount})));
  };
  add('preview-opening','opening',start,{apartment:120000000,car:24000000,travel:6500000,reserve:1500000,food:750000},'Синтетический начальный остаток');
  add('preview-income-one','income',shift(day,-55),{apartment:1600000,car:550000,travel:300000},'Шаг к мечте');
  add('preview-income-two','income',shift(day,-24),{apartment:1800000,car:650000,travel:450000},'Ещё ближе');
  add('preview-income-three','income',shift(day,-3),{apartment:2200000,car:800000,travel:250000},'Маленькое чудо');
  tables.goals=[{account:'apartment',name:'Квартира',target:180000000,version:'preview-1'},{account:'car',name:'Бибика',target:80000000,version:'preview-1'},{account:'travel',name:'Путешествия',target:12000000,version:'preview-1'}];
  tables.plans=[{effective:start}];
  for(const [kind,date,amount,split] of [['salary',8,3000000,{apartment:1800000,car:600000,travel:300000,food:300000}],['advance',20,1500000,{apartment:900000,car:300000,travel:150000,reserve:150000}]]){
    tables.schedule.push({effective:start,kind,day:date,amount});
    tables.plan_items.push(...Object.entries(split).map(([account,value])=>({effective:start,kind,account,amount:value})));
  }
  return {format:1,tables};
}
