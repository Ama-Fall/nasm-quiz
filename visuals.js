'use strict';
/* Original schematic diagrams for the NASM CPT Quiz, Chapters 1-3 only,
   drawn as inline SVG in the site's midnight-indigo style. No copied
   textbook or NASM images, and nothing beyond the topics the questions
   in data.js actually cover. (These chapters do not cover stages of
   change, SMART goals, self-efficacy, or decisional balance, so there
   are deliberately no diagrams for those.)

   Leak rule, same as the NHA site: every diagram has a blank version,
   svg(false), used before a question is answered. Blank versions
   contain no text at all (enforced by test-visuals.js) and drop every
   answer-bearing detail: labels, numbers, arrows, identifying icons,
   and category colours, leaving only a neutral layout skeleton. The
   labelled version, svg(true), appears only after answering. */
(function (root) {
  var C = { bg:'#161c31', panel:'#202842', panel2:'#273153', ink:'#f3f5ff',
    muted:'#c0c7e4', line:'#39456f', cyan:'#3fd8e8', violet:'#b79cff',
    coral:'#ff9a7a', pink:'#ff8fc0', mint:'#5ee6b0', deep:'#0c101f',
    neutral:'#2a3357', neutral2:'#232c4c' };
  function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
  function txt(x,y,s,o){o=o||{};return '<text x="'+x+'" y="'+y+'" font-size="'+(o.size||14)+
    '" fill="'+(o.fill||C.ink)+'" text-anchor="'+(o.anchor||'middle')+'" font-weight="'+
    (o.weight||700)+'">'+esc(s)+'</text>';}
  function lines(x,y,arr,o){o=o||{};var h=o.gap||17;
    return arr.map(function(s,i){return txt(x,y+i*h,s,o);}).join('');}
  function ln(x1,y1,x2,y2,stroke,w,dash){return '<line x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+
    '" stroke="'+stroke+'" stroke-width="'+(w||2)+'" stroke-linecap="round"'+
    (dash?' stroke-dasharray="'+dash+'"':'')+'/>';}
  function circ(x,y,r,fill,stroke,w){return '<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+
    (fill||'none')+'" stroke="'+(stroke||'none')+'" stroke-width="'+(w||0)+'"/>';}
  function rect(x,y,w,h,r,fill,stroke,sw){return '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+
    h+'" rx="'+(r||0)+'" fill="'+(fill||'none')+'" stroke="'+(stroke||'none')+
    '" stroke-width="'+(sw||0)+'"/>';}
  function path(d,stroke,w,fill){return '<path d="'+d+'" stroke="'+(stroke||'none')+
    '" stroke-width="'+(w||2)+'" fill="'+(fill||'none')+
    '" stroke-linecap="round" stroke-linejoin="round"/>';}
  function arrow(x1,y1,x2,y2,color){var a=Math.atan2(y2-y1,x2-x1),L=9;
    return ln(x1,y1,x2,y2,color,2.5)+'<polygon points="'+x2+','+y2+' '+
      (x2-L*Math.cos(a-.45))+','+(y2-L*Math.sin(a-.45))+' '+
      (x2-L*Math.cos(a+.45))+','+(y2-L*Math.sin(a+.45))+'" fill="'+color+'"/>';}
  function open(h){
    return '<svg viewBox="0 0 520 '+(h||300)+'" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">'+
      rect(0,0,520,h||300,18,C.bg,C.line,1.5)+
      circ(472,18,86,'rgba(63,216,232,.10)')+circ(24,(h||300)-8,76,'rgba(124,92,255,.12)');
  }
  /* A card that is coloured only when labelled; blank cards are all the
     same neutral indigo so colour can never carry the answer. */
  function card(x,y,w,h,labeled,accent){
    return rect(x,y,w,h,14,labeled?C.panel:C.neutral2,C.line,1.2)+
      rect(x,y,w,5,2.5,labeled?accent:C.neutral);
  }
  function orb(x,y,r,labeled,color){
    return circ(x,y,r,labeled?color:C.neutral,C.line,1.2);
  }
  function head(labeled,title,sub){
    return labeled ? txt(260,34,title,{size:17,weight:850})+
      (sub?txt(260,56,sub,{size:12.5,fill:C.muted}):'') : '';
  }

  var DIAGRAMS = {

    opt: {
      title: 'The OPT model',
      alt: 'Five rising steps. Level one, stabilization: phase 1 Stabilization Endurance. Level two, strength: phase 2 Strength Endurance, phase 3 Muscular Development, phase 4 Maximal Strength. Level three, power: phase 5 Power.',
      blankAlt: 'Unlabelled diagram of five rising steps, with no names or numbers.',
      caption: 'Five phases across three levels: stabilization, then strength, then power. Stabilization Endurance always comes first, Power last.',
      svg: function (labeled) {
        var s = open(300) + head(labeled,'Optimum Performance Training (OPT) model','five phases · three levels');
        var phases = [
          [['Stabilization','Endurance'],C.cyan],[['Strength','Endurance'],C.mint],
          [['Muscular','Development'],C.violet],[['Maximal','Strength'],C.pink],
          [['Power',''],C.coral]];
        for (var i=0;i<5;i++){
          var x=28+i*95, h=74+i*24, y=248-h;
          s += card(x,y,86,h,labeled,phases[i][1]);
          s += orb(x+43,y+24,13,labeled,phases[i][1]);
          if (labeled){
            s += txt(x+43,y+29,String(i+1),{size:14,fill:C.deep,weight:850});
            s += lines(x+43,y+58,phases[i][0].filter(Boolean),{size:11.5,weight:800,gap:14});
          }
        }
        if (labeled){
          s += txt(71,278,'Stabilization',{size:12,fill:C.cyan,weight:800});
          s += txt(261,278,'Strength',{size:12,fill:C.violet,weight:800});
          s += txt(451,278,'Power',{size:12,fill:C.coral,weight:800});
          s += ln(28,262,114,262,C.cyan,2)+ln(123,262,399,262,C.violet,2)+ln(408,262,494,262,C.coral,2);
        }
        return s+'</svg>';
      }
    },

    ncd: {
      title: 'Noncommunicable disease',
      alt: 'Four main groups of noncommunicable disease: cardiovascular disease, cancers, chronic respiratory disease including COPD, and diabetes. Long lasting and not contagious, often three months or more.',
      blankAlt: 'Unlabelled diagram of four plain panels, with no names.',
      caption: 'The four main groups. Long lasting, not contagious, often three months or more. COPD sits in chronic respiratory; hypertension and high cholesterol are not separate main groups.',
      svg: function (labeled) {
        var s = open(290) + head(labeled,'Noncommunicable disease','long lasting · not contagious · often 3 months or more');
        var g = [
          [['Cardio-','vascular'],C.coral,'heart'],[['Cancers',''],C.violet,'cell'],
          [['Chronic','respiratory'],C.cyan,'lungs'],[['Diabetes',''],C.mint,'drop']];
        for (var i=0;i<4;i++){
          var x=24+i*121;
          s += card(x,82,110,150,labeled,g[i][1]);
          s += orb(x+55,128,26,labeled,'rgba(255,255,255,.06)');
          if (labeled){
            var cx=x+55, cy=128, col=g[i][1];
            if (g[i][2]==='heart') s += path('M'+cx+' '+(cy+14)+' C'+(cx-20)+' '+(cy-2)+' '+(cx-14)+' '+(cy-16)+' '+cx+' '+(cy-7)+' C'+(cx+14)+' '+(cy-16)+' '+(cx+20)+' '+(cy-2)+' '+cx+' '+(cy+14)+' Z','none',0,col);
            if (g[i][2]==='cell') s += circ(cx,cy,15,'none',col,3)+circ(cx-3,cy-2,6,col)+circ(cx+14,cy+12,4,col)+circ(cx-15,cy+10,3,col);
            if (g[i][2]==='lungs') s += path('M'+cx+' '+(cy-16)+' V'+(cy+2),col,3)+path('M'+(cx-4)+' '+(cy-4)+' C'+(cx-20)+' '+(cy-8)+' '+(cx-20)+' '+(cy+14)+' '+(cx-6)+' '+(cy+15)+' Z','none',0,col)+path('M'+(cx+4)+' '+(cy-4)+' C'+(cx+20)+' '+(cy-8)+' '+(cx+20)+' '+(cy+14)+' '+(cx+6)+' '+(cy+15)+' Z','none',0,col);
            if (g[i][2]==='drop') s += path('M'+cx+' '+(cy-17)+' C'+(cx+13)+' '+(cy+2)+' '+(cx+12)+' '+(cy+15)+' '+cx+' '+(cy+15)+' C'+(cx-12)+' '+(cy+15)+' '+(cx-13)+' '+(cy+2)+' '+cx+' '+(cy-17)+' Z','none',0,col);
            s += lines(cx,182,g[i][0].filter(Boolean),{size:13,weight:800,gap:16});
            if (i===2) s += txt(cx,220,'includes COPD',{size:10.5,fill:C.muted});
          }
        }
        if (labeled) s += txt(260,268,'Acute is the opposite: sudden and short, clearing in days',{size:12.5,fill:C.muted});
        return s+'</svg>';
      }
    },

    bmi: {
      title: 'Body mass index (BMI)',
      alt: 'BMI scale: healthy 18.5 to 24.9, overweight 25 to 29.9, class I obesity 30 to 34.9, class II 35 to 39.9, class III 40 and above. BMI cannot tell muscle from fat.',
      blankAlt: 'Unlabelled scale made of plain segments, with no numbers or names.',
      caption: 'Kilograms divided by meters squared, or 703 x pounds divided by inches squared. It cannot tell muscle from fat, so it can misclassify a muscular athlete.',
      svg: function (labeled) {
        var s = open(270) + head(labeled,'Body mass index (BMI)','weight relative to height');
        var seg = [[['Healthy'],'18.5–24.9',C.mint],[['Over-','weight'],'25–29.9',C.cyan],
          [['Class I','obesity'],'30–34.9',C.violet],[['Class II','obesity'],'35–39.9',C.pink],
          [['Class III','obesity'],'40+',C.coral]];
        for (var i=0;i<5;i++){
          var x=24+i*96;
          s += rect(x,104,90,54,10,labeled?seg[i][2]:C.neutral,C.line,1.2);
          if (labeled){
            s += txt(x+45,137,seg[i][1],{size:13,fill:C.deep,weight:850});
            s += lines(x+45,184,seg[i][0],{size:12.5,weight:800,gap:15});
          }
        }
        if (labeled){
          s += txt(260,238,'Muscle and fat read the same here — a muscular athlete can land in overweight',{size:12,fill:C.muted});
          s += path('M70 88 h44 M82 80 v16 M102 80 v16 M74 83 v10 M110 83 v10',C.cyan,4);
        }
        return s+'</svg>';
      }
    },

    bp: {
      title: 'Blood pressure categories',
      alt: 'Normal below 120 over 80. Elevated 120 to 129 systolic with diastolic below 80. Stage 1 hypertension 130 to 139 or 80 to 89. Crisis above 180 and or above 120. Either number can set the category.',
      blankAlt: 'Unlabelled diagram of four plain panels beside a gauge, with no numbers.',
      caption: 'The categories used in these questions. Either number can set the category: 126/76 is elevated, 134/84 is stage 1. Activity may lower systolic by about 4 to 9 mmHg on average.',
      svg: function (labeled) {
        var s = open(300) + head(labeled,'Blood pressure','systolic / diastolic · either number counts');
        var rows = [['Normal','below 120 / 80',C.mint],['Elevated','120–129 and below 80',C.cyan],
          ['Stage 1 hypertension','130–139 or 80–89',C.violet],['Crisis','above 180 and/or above 120',C.coral]];
        for (var i=0;i<4;i++){
          var y=78+i*52;
          s += card(70,y,380,42,labeled,rows[i][2]);
          s += orb(98,y+21,10,labeled,rows[i][2]);
          if (labeled){
            s += txt(122,y+27,rows[i][0],{size:14,weight:850,anchor:'start'});
            s += txt(434,y+27,rows[i][1],{size:12.5,fill:C.muted,anchor:'end'});
          }
        }
        return s+'</svg>';
      }
    },

    scope: {
      title: 'Scope of practice',
      alt: 'Inside a trainer scope: signed health history, apparently healthy or medically cleared clients, safe individual programs, general nutrition and lifestyle information, current CPR and AED. Outside: diagnosing, treating pain, disease, or mental illness, nutrition therapy. Unusual pain means stop and refer.',
      blankAlt: 'Unlabelled diagram of two plain panels, with no words or marks.',
      caption: 'Diagnosing and treating are never included. Unusual pain means stop the session and refer out: rehabilitation to a physical therapist, nutrition therapy to a registered dietitian nutritionist.',
      svg: function (labeled) {
        var s = open(320) + head(labeled,'Scope of practice','');
        var cols = [
          [24,C.mint,'Inside',['Signed health history','Healthy / cleared clients','Safe individual programs','General nutrition info','CPR / AED current'],'check'],
          [268,C.coral,'Outside — refer',['Diagnosing anything','Treating pain or disease','Treating mental illness','Nutrition therapy','Prescribing treatment'],'cross']];
        cols.forEach(function(c){
          s += card(c[0],58,228,228,labeled,c[1]);
          if (!labeled) return;
          s += txt(c[0]+114,90,c[2],{size:15,weight:850,fill:c[1]});
          c[3].forEach(function(t,i){
            var y=126+i*34;
            s += c[4]==='check'
              ? path('M'+(c[0]+20)+' '+y+' l6 6 l11 -13',c[1],3)
              : path('M'+(c[0]+20)+' '+(y-6)+' l12 12 M'+(c[0]+32)+' '+(y-6)+' l-12 12',c[1],3);
            s += txt(c[0]+46,y+5,t,{size:12.5,anchor:'start',weight:750});
          });
        });
        return s+'</svg>';
      }
    },

    business: {
      title: 'Sales process and marketing tools',
      alt: 'Sales process in order: identify needs, communicate solutions, ask for a financial commitment. Below, a SWOT analysis of strengths, weaknesses, opportunities and threats, beside the Four Ps: product, price, promotion and place.',
      blankAlt: 'Unlabelled diagram of three panels above two panels, with no words or arrows.',
      caption: 'Needs first, money last. SWOT and the Four P’s are different tools, and marketing itself communicates features, advantages, and benefits.',
      svg: function (labeled) {
        var s = open(330) + head(labeled,'Sales process','');
        var steps = [[['Identify','needs'],C.cyan],[['Communicate','solutions'],C.violet],
          [['Ask for a financial','commitment'],C.coral]];
        steps.forEach(function(st,i){
          var x=24+i*166;
          s += card(x,58,142,72,labeled,st[1]);
          if (labeled){
            s += orb(x+71,80,11,true,st[1])+txt(x+71,85,String(i+1),{size:12,fill:C.deep,weight:850});
            s += lines(x+71,108,st[0],{size:12,weight:800,gap:14});
            if (i<2) s += arrow(x+146,94,x+162,94,C.muted);
          }
        });
        var boxes = [[24,C.mint,'SWOT analysis',['Strengths','Weaknesses','Opportunities','Threats']],
          [268,C.pink,'The Four P’s',['Product','Price','Promotion','Place']]];
        boxes.forEach(function(b){
          s += card(b[0],158,228,140,labeled,b[1]);
          if (!labeled) return;
          s += txt(b[0]+114,186,b[2],{size:14.5,weight:850,fill:b[1]});
          b[3].forEach(function(t,i){
            var x=b[0]+18+(i%2)*104, y=202+Math.floor(i/2)*44;
            s += rect(x,y,96,34,17,'rgba(255,255,255,.06)',C.line,1)+
              txt(x+48,y+22,t,{size:11.5,weight:800});
          });
        });
        return s+'</svg>';
      }
    },

    sdt: {
      title: 'Self-determination theory',
      alt: 'Three needs around motivation: competence, feeling capable; relatedness, feeling connected; autonomy, having choice and control.',
      blankAlt: 'Unlabelled diagram of three plain circles around a center circle.',
      caption: 'Competence, relatedness, and autonomy. Choice feeds autonomy, growing skill feeds competence, and being known by the group feeds relatedness.',
      svg: function (labeled) {
        var s = open(320) + head(labeled,'Self-determination theory','three needs');
        var n = [[260,118,C.cyan,'Competence','feeling capable'],
          [128,238,C.mint,'Relatedness','feeling connected'],
          [392,238,C.coral,'Autonomy','choice and control']];
        s += circ(260,205,44,labeled?C.panel2:C.neutral2,C.line,1.4);
        if (labeled) s += lines(260,200,['Moti-','vation'],{size:13,weight:850,gap:15});
        n.forEach(function(c){
          if (labeled) s += ln(260,205,c[0],c[1],C.line,2,'5 5');
          s += circ(c[0],c[1],52,labeled?C.panel:C.neutral2,labeled?c[2]:C.line,2);
          if (labeled) s += txt(c[0],c[1]+2,c[3],{size:13.5,weight:850,fill:c[2]})+
            txt(c[0],c[1]+22,c[4],{size:10.5,fill:C.muted});
        });
        return s+'</svg>';
      }
    },

    motivation: {
      title: 'Motivation',
      alt: 'Amotivation is little or no drive. Extrinsic motivation leans on outside rewards. Intrinsic motivation comes from enjoying the work itself. Motivation has intensity, how strong the drive is, and direction, what it targets. Ambivalence is mixed feelings.',
      blankAlt: 'Unlabelled diagram of three plain panels and a bar, with no words.',
      caption: 'Extrinsic and intrinsic can coexist and shift, and intrinsic links to long-term adherence. Ambivalence is mixed feelings, not missing drive.',
      svg: function (labeled) {
        var s = open(320) + head(labeled,'Motivation','intensity · direction');
        var cols = [[24,C.violet,['Amo-','tivation'],['little or','no drive'],18],
          [190,C.cyan,['Extrinsic',''],['outside rewards','and recognition'],58],
          [356,C.mint,['Intrinsic',''],['the work itself','feels satisfying'],96]];
        cols.forEach(function(c){
          s += card(c[0],76,140,150,labeled,c[1]);
          var bh=labeled?c[5]:58; s += rect(c[0]+52,196-bh,36,bh,8,labeled?c[1]:C.neutral);
          if (labeled){
            s += lines(c[0]+70,104,c[2].filter(Boolean),{size:13.5,weight:850,fill:c[1],gap:15});
          }
        });
        if (labeled){
          cols.forEach(function(c){ s += lines(c[0]+70,248,c[3],{size:11.5,fill:C.muted,gap:14}); });
          s += arrow(70,296,360,296,C.coral)+txt(392,301,'direction',{size:12,fill:C.coral,weight:800});
          s += txt(260,68,'bar height = intensity, how strong the drive is',{size:11,fill:C.muted});
        }
        return s+'</svg>';
      }
    },

    adherence: {
      title: 'Barriers, goals, and support',
      alt: 'Barriers: physical ones like illness, injury, transport and a safe place, and perceived ones like time and energy. Goals: process goals are the behavior, outcome goals the end result, one or two short term goals. Support: instrumental, emotional, informational and companionship.',
      blankAlt: 'Unlabelled diagram of three plain columns, with no words.',
      caption: 'Time is the top barrier at all ages; a time log and attainable goals help. Adjusting a goal is not failure if it stays attainable.',
      svg: function (labeled) {
        var s = open(330) + head(labeled,'Sticking with it','');
        var cols = [
          [20,C.coral,'Barriers',[['Physical','illness · injury'],['','transport · safe place'],['Perceived','time · energy']]],
          [184,C.cyan,'Goals',[['Process','the behavior'],['Outcome','the end result'],['Start','1–2 short-term']]],
          [348,C.mint,'Support',[['Instrumental','rides · childcare'],['Emotional','encouragement'],['Informational','accurate advice'],['Companionship','train together']]]];
        cols.forEach(function(c){
          s += card(c[0],58,152,240,labeled,c[1]);
          if (!labeled) return;
          s += txt(c[0]+76,88,c[2],{size:15,weight:850,fill:c[1]});
          c[3].forEach(function(r,i){
            var y=122+i*46;
            if (r[0]) s += txt(c[0]+76,y,r[0],{size:12.5,weight:850});
            s += txt(c[0]+76,y+(r[0]?18:0),r[1],{size:10.5,fill:C.muted});
          });
        });
        return s+'</svg>';
      }
    }
  };

  function assign(map, diagram, ids) {
    ids.split(' ').forEach(function (id) { if (id) map[id] = { pre: diagram, post: diagram }; });
  }
  var QUESTIONS = {};
  assign(QUESTIONS, 'opt', 'ch1-q02 ch1-q16');
  assign(QUESTIONS, 'ncd', 'ch1-q04 ch1-q19 ch1-q20 ch1-q25');
  assign(QUESTIONS, 'bmi', 'ch1-q05 ch1-q06 ch1-q21 ch1-q22');
  assign(QUESTIONS, 'bp', 'ch1-q07 ch1-q23 ch1-q24');
  assign(QUESTIONS, 'scope', 'ch1-q13 ch1-q28 ch1-q29 ch3-q30');
  assign(QUESTIONS, 'business', 'ch2-q08 ch2-q14 ch2-q24 ch2-q27 ch2-q29');
  assign(QUESTIONS, 'sdt', 'ch3-q04 ch3-q18 ch3-q19');
  assign(QUESTIONS, 'motivation', 'ch3-q02 ch3-q03 ch3-q16 ch3-q17 ch3-q23');
  assign(QUESTIONS, 'adherence', 'ch3-q07 ch3-q08 ch3-q10 ch3-q11 ch3-q20 ch3-q21 ch3-q22 ch3-q25');

  root.QUIZ_VISUALS = { diagrams: DIAGRAMS, questions: QUESTIONS };
})(typeof window !== 'undefined' ? window : globalThis);
