/* Queen of the Rosary Comprehensive Secondary School, Eziowelle (QRC)
   Public website + role portals. Supabase backend; see README.md.
   Result-code generation is Super Admin only, enforced in SQL RPCs. */
(function () {
"use strict";
var CFG = window.QRC_CONFIG || {};
var configured = !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY);
var sb = configured && window.supabase ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY) : null;

var SCHOOL = {
  name: "Queen of the Rosary Comprehensive Secondary School",
  short: "QRC Eziowelle",
  motto: "Knowledge and Service",
  place: "St Edward's Catholic Church, Eziowelle, Idemili North, Anambra State",
  phone: "+234 907 002 2377", // from public listing - school to verify
  facebook: "https://web.facebook.com/profile.php?id=100064128698645",
  founded: "1991"
};

var state = { user: null, profile: null, roles: [] };
var app = document.getElementById("app");

function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
function route(){var h=location.hash.replace(/^#\/?/,"");return h.split("/").filter(Boolean);}
function go(p){location.hash="#/"+p;}
function hasRole(r){return state.roles.indexOf(r)>=0;}
function isSuper(){return hasRole("super_admin");}
function isAdmin(){return hasRole("admin")||isSuper();}
function primaryRole(){
  var order=["super_admin","admin","teacher","parent","student"];
  for(var i=0;i<order.length;i++) if(hasRole(order[i])) return order[i];
  return null;
}

/* ---------- flexible search matching ----------
   Every search box on the site matches the same forgiving way, so
   nobody has to type a value exactly as it is stored: case, spaces
   and punctuation are ignored ("ss3", "SS 3" and "S.S.3" all find
   SS 3; "jss1a" finds JSS 1A; "firstterm" finds First Term), number
   words and ordinals count as digits ("ss three", "1st term",
   "second term"), and multi-word searches match token by token in
   any order ("Promise Sunday", "progency gmail"), so partial names
   and emails still find their record. Use searchMatch(query, fields)
   in every search filter instead of indexOf on a lowercased string. */
var SEARCH_NUMBER_WORDS={
  zero:"0",one:"1",two:"2",three:"3",four:"4",five:"5",six:"6",
  seven:"7",eight:"8",nine:"9",ten:"10",eleven:"11",twelve:"12",
  first:"1",second:"2",third:"3",fourth:"4",fifth:"5",sixth:"6",
  seventh:"7",eighth:"8",ninth:"9",tenth:"10",
  ii:"2",iii:"3",iv:"4",vi:"6"
};
function searchTokens(value){
  var text=String(value==null?"":value);
  if(text.normalize) text=text.normalize("NFD").replace(/[\u0300-\u036f]/g,"");
  text=text.toLowerCase().replace(/&/g," and ");
  /* Spelled-out school levels and glued class/term words. */
  text=text.replace(/\bjunior\s+secondary(?:\s+school)?\b/g,"jss")
           .replace(/\bsenior\s+secondary(?:\s+school)?\b/g,"ss")
           .replace(/\b(jss|ss)(one|two|three|four|five|six)\b/g,
             function(m,level,word){return level+SEARCH_NUMBER_WORDS[word];})
           .replace(/\b(first|second|third|fourth|fifth|sixth|one|two|three)term\b/g,
             function(m,word){return SEARCH_NUMBER_WORDS[word]+"term";});
  return text.replace(/[^a-z0-9]+/g," ").split(/\s+/).filter(Boolean)
    .map(function(token){
      if(SEARCH_NUMBER_WORDS[token]) return SEARCH_NUMBER_WORDS[token];
      var ordinal=token.match(/^(\d+)(?:st|nd|rd|th)$/);
      if(ordinal) token=ordinal[1];
      if(/^\d+$/.test(token)) token=String(parseInt(token,10));
      return token;
    });
}
function normalizeSearch(value){return searchTokens(value).join("");}
function searchTokenMatches(queryToken,hayTokens){
  return hayTokens.some(function(hayToken){
    if(hayToken===queryToken) return true;
    /* Short or purely numeric tokens must match a whole token, so
       "ss 3" cannot match SS 1 through a 3 hiding in a phone number. */
    if(queryToken.length<=2||/^\d+$/.test(queryToken)) return false;
    return hayToken.indexOf(queryToken)>=0;
  });
}
function searchMatch(query,fields){
  if(!String(query==null?"":query).trim()) return true;
  var compactQuery=normalizeSearch(query);
  if(!compactQuery) return true;
  if(!Array.isArray(fields)) fields=[fields];
  var fieldTokens=fields.map(function(field){
    return searchTokens(Array.isArray(field)?field.join(" "):field);
  });
  var compactHaystack=fieldTokens.map(function(tokens){
    return tokens.join("");
  }).join("");
  if(compactHaystack.indexOf(compactQuery)>=0) return true;
  var queryTokens=searchTokens(query);
  if(queryTokens.length<2) return false;
  var allTokens=[];
  fieldTokens.forEach(function(tokens){allTokens=allTokens.concat(tokens);});
  return queryTokens.every(function(token){
    return searchTokenMatches(token,allTokens);
  });
}

/* ---------- pagination: highest 8 in any listing ----------
   Every listing page (students, teachers, users, subjects,
   activities, payments, announcements, events and the rest) shows
   at most PAGE_SIZE items; the remainder sit behind Previous/Next.
   pagerSlice(key, items) returns the current page's items,
   pagerHtml(key, total) the controls (nothing when one page), and
   pagerBind(root, key, render) wires the buttons to re-render.
   Call pagerReset(key) whenever a search/filter changes so the
   user lands back on page 1. Homepage carousels are exempt. */
var PAGE_SIZE=8;
var pagerPages={};
function pagerPage(key,total){
  var pages=Math.max(1,Math.ceil((total||0)/PAGE_SIZE));
  var page=pagerPages[key]||1;
  if(page>pages) page=pages;
  if(page<1) page=1;
  pagerPages[key]=page;
  return page;
}
function pagerSlice(key,items){
  items=items||[];
  var page=pagerPage(key,items.length);
  return items.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE);
}
function pagerHtml(key,total){
  total=total||0;
  if(total<=PAGE_SIZE) return "";
  var pages=Math.ceil(total/PAGE_SIZE), page=pagerPage(key,total);
  return '<nav class="pager" aria-label="Pagination">'+
    '<button type="button" class="btn small alt pager-btn" data-pager="'+esc(key)+
      '" data-pager-page="'+(page-1)+'"'+(page<=1?" disabled":"")+'>&#8249; Previous</button>'+
    '<span class="pager-info" aria-live="polite">Page '+page+' of '+pages+
      ' <span class="pager-total">('+total+' items)</span></span>'+
    '<button type="button" class="btn small alt pager-btn" data-pager="'+esc(key)+
      '" data-pager-page="'+(page+1)+'"'+(page>=pages?" disabled":"")+'>Next &#8250;</button></nav>';
}
function pagerReset(key){pagerPages[key]=1;}
function pagerBind(root,key,render){
  if(!root) return;
  Array.prototype.forEach.call(
    root.querySelectorAll('[data-pager="'+key+'"]'),function(b){
      b.addEventListener("click",function(){
        if(b.disabled) return;
        pagerPages[key]=parseInt(b.getAttribute("data-pager-page"),10)||1;
        render();
      });
    });
}


/* ---------- silent image compression ----------
   Every user-uploaded picture (admission passport, profile picture
   for student/teacher/parent/admin) is decoded, centre-cropped,
   resized and re-encoded as JPEG in the browser BEFORE anything is
   sent to Supabase storage/database. The original file is never
   uploaded. Canvas re-encoding also strips EXIF/metadata. This is
   silent: no progress UI and no message about compression. */
var IMAGE_MAX_INPUT_BYTES=25*1024*1024;
function imageFileError(file,label){
  label=label||"picture";
  if(!file) return "Please choose a "+label+".";
  var name=String(file.name||"").toLowerCase(), type=String(file.type||"").toLowerCase();
  if(type==="image/svg+xml"||/\.svg$/.test(name))
    return "Please choose a photo (JPEG, PNG or WebP), not an SVG file.";
  var looksImage=/^image\//.test(type)||/\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/.test(name);
  if(!looksImage) return "The "+label+" must be an image file (JPEG, PNG or WebP).";
  if(file.size>IMAGE_MAX_INPUT_BYTES)
    return "That "+label+" is too large. Please choose a photo under 25MB.";
  if(!file.size) return "That "+label+" appears to be empty. Please choose another photo.";
  return "";
}
function isHeicFile(file){
  return /heic|heif/.test(String(file&&file.type||"").toLowerCase())||
    /\.(heic|heif)$/.test(String(file&&file.name||"").toLowerCase());
}
function decodeImageFile(file){
  function viaImage(){
    return new Promise(function(resolve,reject){
      var img=new Image(), url=URL.createObjectURL(file);
      img.onload=function(){URL.revokeObjectURL(url);resolve(img);};
      img.onerror=function(){URL.revokeObjectURL(url);reject(new Error("decode"));};
      img.src=url;
    });
  }
  if(window.createImageBitmap){
    /* imageOrientation:"from-image" applies EXIF rotation where supported */
    return createImageBitmap(file,{imageOrientation:"from-image"})
      .catch(function(){return createImageBitmap(file);})
      .catch(viaImage);
  }
  return viaImage();
}
function canvasToJpeg(canvas,quality){
  return new Promise(function(resolve,reject){
    if(canvas.toBlob){
      canvas.toBlob(function(blob){
        if(blob) resolve(blob); else reject(new Error("encode"));
      },"image/jpeg",quality);
    }else{
      try{
        var data=canvas.toDataURL("image/jpeg",quality), bin=atob(data.split(",")[1]);
        var bytes=new Uint8Array(bin.length);
        for(var i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
        resolve(new Blob([bytes],{type:"image/jpeg"}));
      }catch(e){reject(e);}
    }
  });
}
function drawSquareImage(source,size){
  var sw=source.naturalWidth||source.width, sh=source.naturalHeight||source.height;
  var side=Math.min(sw,sh), sx=(sw-side)/2, sy=(sh-side)/2;
  /* Step down gradually so large phone photos stay sharp at 256/300px */
  var current=source, cw=side, ch=side, cx=sx, cy=sy;
  while(cw>size*2){
    var next=Math.max(size,Math.floor(cw/2));
    var step=document.createElement("canvas"); step.width=next; step.height=next;
    var sctx=step.getContext("2d");
    sctx.imageSmoothingEnabled=true; sctx.imageSmoothingQuality="high";
    sctx.drawImage(current,cx,cy,cw,ch,0,0,next,next);
    current=step; cw=next; ch=next; cx=0; cy=0;
  }
  var canvas=document.createElement("canvas"); canvas.width=size; canvas.height=size;
  var ctx=canvas.getContext("2d");
  ctx.fillStyle="#fff"; ctx.fillRect(0,0,size,size);
  ctx.imageSmoothingEnabled=true; ctx.imageSmoothingQuality="high";
  ctx.drawImage(current,cx,cy,cw,ch,0,0,size,size);
  return canvas;
}
/* compressImage(file,{maxSize,quality,targetKB}) -> Promise<Blob JPEG>
   Square centre crop (passport/avatar), quality steps down, then
   dimensions step down if needed, until the target size is met. */
function compressImage(file,opts){
  opts=opts||{};
  var maxSize=opts.maxSize||256, startQuality=opts.quality||0.82;
  var targetBytes=(opts.targetKB||60)*1024, label=opts.label||"picture";
  var err=imageFileError(file,label);
  if(err) return Promise.reject(new Error(err));
  return decodeImageFile(file).then(function(source){
    var sw=source.naturalWidth||source.width, sh=source.naturalHeight||source.height;
    if(!sw||!sh) throw new Error("decode");
    var sizes=[maxSize];
    [224,192,160,128].forEach(function(n){if(n<maxSize) sizes.push(n);});
    var qualities=[], q=startQuality;
    while(q>=0.3){qualities.push(Math.round(q*100)/100); q-=0.1;}
    var best=null;
    function trySize(si){
      var canvas=drawSquareImage(source,sizes[si]);
      function tryQuality(qi){
        return canvasToJpeg(canvas,qualities[qi]).then(function(blob){
          if(!best||blob.size<best.size) best=blob;
          if(blob.size<=targetBytes) return blob;
          if(qi<qualities.length-1) return tryQuality(qi+1);
          if(si<sizes.length-1) return trySize(si+1);
          return best;
        });
      }
      return tryQuality(0);
    }
    return trySize(0).then(function(blob){
      if(source.close) source.close();
      return blob;
    },function(e){if(source.close) source.close(); throw e;});
  }).catch(function(e){
    if(e&&e.message&&e.message!=="decode"&&e.message!=="encode") throw e;
    throw new Error(isHeicFile(file)
      ? "This phone photo format (HEIC) could not be read here. Please choose a JPEG or PNG version of the photo."
      : "Could not read that "+label+". Please choose a clear JPEG or PNG photo.");
  });
}

/* ---------- public chrome ---------- */
var NAV=[["","Home"],["about","About"],["academics","Academics"],["admissions","Admissions"],
["news","News"],["events","Events"],["gallery","Gallery"],["results","Check Result"],["contact","Contact"]];
function chrome(active, body){
  var links=NAV.map(function(n){return '<a href="#/'+n[0]+'" class="'+(active===n[0]?"on":"")+'">'+n[1]+"</a>";}).join("");
  app.innerHTML =
  '<header class="site"><div class="navwrap"><a href="#/" aria-label="QRC homepage" style="display:flex;flex:none"><img class="crest" src="'+(window.QRC_LOGO||"")+'" alt="QRC school crest"></a>'+
  '<div class="brand"><b>'+esc(SCHOOL.name)+'</b><span>Eziowelle · '+esc(SCHOOL.motto)+'</span></div>'+
  '<button class="hamburger" id="hamburger" aria-label="Open menu" aria-expanded="false" aria-controls="mainnav"><span></span><span></span><span></span></button>'+
  '<nav class="main" id="mainnav" aria-label="Main">'+links+'<a href="#/portal-gateway" class="btn small nav-portal">Portal</a></nav></div></header>'+
  '<main class="wrap">'+body+'</main>'+
  '<footer class="site"><div class="wrap footer-grid">'+
  '<div><div class="footer-name">'+esc(SCHOOL.name)+', Eziowelle</div><p class="footer-motto">'+esc(SCHOOL.motto)+'.</p>'+
  '<p><a href="#/admissions">Admissions</a> · <a href="#/results">Check Result</a> · <a href="#/portal-gateway">Portal</a> · <a href="#/gallery">Gallery</a></p></div>'+
  '<div><h4>Visit</h4><p>'+esc(SCHOOL.place)+'</p></div>'+
  '<div><h4>Call</h4><p><a href="tel:'+SCHOOL.phone.replace(/\s/g,"")+'">'+SCHOOL.phone+'</a> (to verify)<br><a href="'+SCHOOL.facebook+'" target="_blank" rel="noopener">School Facebook page</a><br>Email: to be supplied by the school</p></div>'+
  '</div><div class="wrap footer-bottom">© '+new Date().getFullYear()+' '+esc(SCHOOL.name)+', Eziowelle. '+esc(SCHOOL.motto)+'.</div></footer>';
  window.scrollTo(0,0);
  var hb=document.getElementById("hamburger"), mn=document.getElementById("mainnav");
  if(hb&&mn){var placeMenu=function(){var hd=document.querySelector("header.site");if(!hd)return;var bottom=Math.max(0,hd.getBoundingClientRect().bottom);mn.style.top=bottom+"px";mn.style.height="calc(100dvh - "+bottom+"px)";};
  var closeMenu=function(){mn.classList.remove("open");hb.classList.remove("open");hb.setAttribute("aria-expanded","false");hb.setAttribute("aria-label","Open menu");document.body.style.overflow="";};
  hb.onclick=function(){var open=mn.classList.toggle("open");hb.classList.toggle("open",open);hb.setAttribute("aria-expanded",open?"true":"false");hb.setAttribute("aria-label",open?"Close menu":"Open menu");document.body.style.overflow=open?"hidden":"";if(open)placeMenu();};
  window.addEventListener("resize",function(){if(window.innerWidth>820){closeMenu();mn.style.top="";mn.style.height="";}else if(mn.classList.contains("open"))placeMenu();});
  mn.addEventListener("click",function(e){if(e.target.tagName==="A")closeMenu();});}
}
function placeholderGallery(n){
  var items=(window.QRC_GALLERY||[]).slice(0,n);
  if(!items.length) return '<div class="gallery"></div>';
  return '<div class="gallery">'+items.map(function(g,i){
    return '<figure class="ph gallery-item" tabindex="0" role="button" data-gallery-source="placeholder" data-gallery-index="'+i+'" aria-label="View photo: '+esc(g.caption)+'"><img src="'+g.src+'" alt="'+esc(g.caption)+'" loading="lazy"><figcaption>'+esc(g.caption)+'</figcaption></figure>';
  }).join("")+"</div>";
}

/* ---------- gallery lightbox + scroll reveal ----------
   School Life (home, 6 photos) and Gallery page (12) images are
   clickable: clicking opens the complete image full screen, where
   left/right arrows (only shown in this view), swipe and keyboard
   arrows move through ALL gallery photos, starting at the clicked
   one. Close with the X, Esc, or clicking the backdrop. */
var galleryDbItems=[];
var lightboxState={items:[],index:0,lastFocus:null,prevOverflow:""};
function galleryAllItems(){
  return (window.QRC_GALLERY||[]).map(function(g){return {src:g.src,caption:g.caption||""};});
}
function ensureLightbox(){
  var lb=document.getElementById("qrc-lightbox");
  if(lb) return lb;
  lb=document.createElement("div");
  lb.id="qrc-lightbox";
  lb.className="lightbox";
  lb.hidden=true;
  lb.setAttribute("role","dialog");
  lb.setAttribute("aria-modal","true");
  lb.setAttribute("aria-label","Photo viewer");
  lb.innerHTML=
    '<div class="lightbox-backdrop"></div>'+
    '<figure class="lightbox-figure">'+
      '<img class="lightbox-img" alt="">'+
      '<figcaption class="lightbox-caption"><span class="lightbox-caption-text"></span>'+
      '<span class="lightbox-counter" aria-live="polite"></span></figcaption>'+
    '</figure>'+
    '<button type="button" class="lightbox-btn lightbox-prev" aria-label="Previous photo">&#8249;</button>'+
    '<button type="button" class="lightbox-btn lightbox-next" aria-label="Next photo">&#8250;</button>'+
    '<button type="button" class="lightbox-btn lightbox-close" aria-label="Close photo viewer">&#215;</button>';
  document.body.appendChild(lb);
  lb.querySelector(".lightbox-prev").addEventListener("click",function(e){e.stopPropagation();stepLightbox(-1);});
  lb.querySelector(".lightbox-next").addEventListener("click",function(e){e.stopPropagation();stepLightbox(1);});
  lb.querySelector(".lightbox-close").addEventListener("click",function(e){e.stopPropagation();closeLightbox();});
  lb.addEventListener("click",function(e){
    if(e.target===lb||e.target.classList.contains("lightbox-backdrop")||e.target.classList.contains("lightbox-figure")) closeLightbox();
  });
  var touchX=null,touchY=null;
  lb.addEventListener("touchstart",function(e){
    if(e.touches.length===1){touchX=e.touches[0].clientX;touchY=e.touches[0].clientY;}
  },{passive:true});
  lb.addEventListener("touchend",function(e){
    if(touchX===null||!e.changedTouches.length) return;
    var dx=e.changedTouches[0].clientX-touchX;
    var dy=e.changedTouches[0].clientY-touchY;
    touchX=null;touchY=null;
    if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy)) stepLightbox(dx<0?1:-1);
  },{passive:true});
  document.addEventListener("keydown",function(e){
    if(lb.hidden) return;
    if(e.key==="Escape") closeLightbox();
    else if(e.key==="ArrowLeft") stepLightbox(-1);
    else if(e.key==="ArrowRight") stepLightbox(1);
    else if(e.key==="Tab"){
      var btns=lb.querySelectorAll(".lightbox-btn");
      var first=btns[0],last=btns[btns.length-1];
      if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
      else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
    }
  });
  window.addEventListener("hashchange",function(){if(!lb.hidden)closeLightbox();});
  return lb;
}
function showLightboxImage(){
  var lb=ensureLightbox();
  var item=lightboxState.items[lightboxState.index];
  if(!item) return;
  var img=lb.querySelector(".lightbox-img");
  img.src=item.src;
  img.alt=item.caption||"School photo";
  lb.querySelector(".lightbox-caption-text").textContent=item.caption||"";
  lb.querySelector(".lightbox-counter").textContent=(lightboxState.index+1)+" / "+lightboxState.items.length;
  var single=lightboxState.items.length<2;
  lb.querySelector(".lightbox-prev").style.display=single?"none":"";
  lb.querySelector(".lightbox-next").style.display=single?"none":"";
  img.classList.remove("lightbox-img-in");
  void img.offsetWidth;
  img.classList.add("lightbox-img-in");
}
function openLightbox(items,index,trigger){
  if(!items||!items.length) return;
  var lb=ensureLightbox();
  lightboxState.items=items;
  lightboxState.index=Math.max(0,Math.min(index||0,items.length-1));
  lightboxState.lastFocus=trigger||document.activeElement;
  lightboxState.prevOverflow=document.body.style.overflow;
  document.body.style.overflow="hidden";
  lb.hidden=false;
  showLightboxImage();
  lb.querySelector(".lightbox-close").focus();
}
function stepLightbox(dir){
  var n=lightboxState.items.length;
  if(n<2) return;
  lightboxState.index=(lightboxState.index+dir+n)%n;
  showLightboxImage();
}
function closeLightbox(){
  var lb=document.getElementById("qrc-lightbox");
  if(!lb||lb.hidden) return;
  lb.hidden=true;
  document.body.style.overflow=lightboxState.prevOverflow||"";
  if(lightboxState.lastFocus&&lightboxState.lastFocus.focus) lightboxState.lastFocus.focus();
}
/* Bind clicks/keys on gallery figures and stagger-reveal them on
   scroll, like the Academics/Character/Community cards. Figures are
   visible by default; only figures below the viewport get the hidden
   starting state, so no-JS / no-IntersectionObserver / reduced
   motion all leave them fully visible. Safe to call again after the
   Gallery page swaps in Supabase photos. */
function setupGallery(){
  var figures=document.querySelectorAll(".gallery>.gallery-item");
  if(!figures.length) return;
  figures.forEach(function(fig){
    if(fig.dataset.galleryBound) return;
    fig.dataset.galleryBound="1";
    var open=function(){
      var idx=parseInt(fig.getAttribute("data-gallery-index"),10)||0;
      var items=fig.getAttribute("data-gallery-source")==="db"?galleryDbItems:galleryAllItems();
      openLightbox(items,idx,fig);
    };
    fig.addEventListener("click",open);
    fig.addEventListener("keydown",function(e){
      if(e.key==="Enter"||e.key===" "){e.preventDefault();open();}
    });
  });
  var reduced=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if(reduced||!("IntersectionObserver" in window)) return;
  var io=new IntersectionObserver(function(entries){
    entries.forEach(function(en){
      if(en.isIntersecting){en.target.classList.add("revealed");io.unobserve(en.target);}
    });
  },{threshold:0.12,rootMargin:"0px 0px -40px 0px"});
  figures.forEach(function(fig,i){
    if(fig.dataset.revealBound) return;
    fig.dataset.revealBound="1";
    fig.style.transitionDelay=((i%6)*0.1)+"s";
    if(fig.getBoundingClientRect().top<window.innerHeight){
      fig.classList.add("revealed");
    }else{
      fig.classList.add("reveal-init");
      io.observe(fig);
    }
  });
}
function emptyBox(text){return '<div class="empty">'+esc(text)+"</div>";}

/* ---------- public pages ---------- */
/* Homepage highlight cards: staggered reveal on scroll into view.
   Cards are visible by default; only cards below the viewport get the
   hidden starting state, so no-JS / no-IntersectionObserver / reduced
   motion all leave them fully visible. */
function setupHighlightReveal(){
  var cards=document.querySelectorAll(".highlight-grid>.card");
  if(!cards.length) return;
  var reduced=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if(reduced||!("IntersectionObserver" in window)) return;
  var io=new IntersectionObserver(function(entries){
    entries.forEach(function(en){
      if(en.isIntersecting){en.target.classList.add("revealed");io.unobserve(en.target);}
    });
  },{threshold:0.15,rootMargin:"0px 0px -40px 0px"});
  cards.forEach(function(card,i){
    card.style.transitionDelay=(i*0.12)+"s";
    if(card.getBoundingClientRect().top<window.innerHeight){
      card.classList.add("revealed");
    }else{
      card.classList.add("reveal-init");
      io.observe(card);
    }
  });
}

function pageHome(){
  chrome("", 
  '<div class="hero" style="background-image:linear-gradient(rgba(20,0,10,.62),rgba(20,0,10,.55)),url('+(window.QRC_HERO||"")+')"><div class="motto">'+esc(SCHOOL.motto)+'</div>'+
  '<h1>Welcome to Queen of the Rosary Comprehensive Secondary School, Eziowelle</h1>'+
  '<p>A Catholic secondary school in Idemili North, Anambra State, founded in '+SCHOOL.founded+', forming students in knowledge, discipline and service.</p>'+
  '<div class="cta"><a class="btn sky" href="#/contact">Contact Us</a><a class="btn alt" href="#/results">Check Result</a><a class="btn alt" href="#/portal-gateway">Portal Login</a><a class="btn" href="#/admissions">Apply for Admission</a></div></div>'+
  '<section class="block about-home"><div class="about-home-inner">'+
  '<img class="about-crest" src="'+(window.QRC_LOGO||"")+'" alt="QRC school crest">'+
  '<div><h2>About the School</h2>'+
  '<p>'+esc(SCHOOL.name)+', Eziowelle, is a Catholic secondary school located at '+esc(SCHOOL.place)+'.</p>'+
  '<p>Founded in '+SCHOOL.founded+' by the late Very Rev. Msgr. Francis Akukwe, the school offers junior and senior secondary education, forming students in knowledge, discipline and service. Our motto is <b>'+esc(SCHOOL.motto)+'</b>.</p>'+
  '<p><a class="btn" href="#/about">Read More About the School</a></p></div></div></section>'+
  '<div class="grid highlight-grid">'+
  '<div class="card"><span class="tag rose">Academics</span><h3>Junior and Senior Secondary</h3><p>Structured teaching from JSS to SS, preparing students for JSCE, WAEC and NECO examinations.</p><a href="#/academics">See academics</a></div>'+
  '<div class="card"><span class="tag">Character</span><h3>Discipline and Faith</h3><p>A Catholic learning environment at St Edward\u2019s, Eziowelle, where moral formation stands beside academic work.</p><a href="#/about">Our story</a></div>'+
  '<div class="card"><span class="tag rose">Community</span><h3>Always Shining</h3><p>Sports, cultural activities and service that build confidence and leadership in every student.</p><a href="#/gallery">View gallery</a></div>'+
  '</div>'+
  '<section class="block"><h2>Latest Announcements</h2><div id="home-news">'+emptyBox("Announcements will appear here once published by the school.")+'</div></section>'+
  '<section class="block"><h2>Upcoming Events</h2><div id="home-events">'+emptyBox("No upcoming events published yet.")+'</div></section>'+
  '<section class="block"><h2>School Life</h2>'+placeholderGallery(6)+'<p><a class="btn" href="#/gallery">See the Full Gallery</a></p></section>'+
  '<section class="reviews-section" aria-label="Parent reviews"><div class="reviews-inner">'+
  '<div class="eyebrow reviews-eyebrow">Parent Reviews</div><h2>What Parents Say</h2>'+
  '<div id="home-reviews"><p class="reviews-empty">Parent reviews will appear here.</p></div>'+
  '</div></section>');
  setupHighlightReveal();
  setupGallery();
  loadPublicLists();
  loadParentReviews();
}
function pageAbout(){
  chrome("about",
  '<section class="block"><h2>About the School</h2>'+
  '<p>'+esc(SCHOOL.name)+', Eziowelle, is a Catholic secondary school located at '+esc(SCHOOL.place)+'.</p>'+
  '<p>The school was founded in '+SCHOOL.founded+' by the late Very Rev. Msgr. Francis Akukwe. It began as St Edward\u2019s Social Centre, Eziowelle, with skills training aimed at self-reliance, and later became Queen of the Rosary Comprehensive Secondary School.</p>'+
  '<p>With over one thousand students, QRC is among the most popular secondary schools in Idemili North, known in academics, games and sports.</p></section>'+
  '<div class="grid">'+
  '<div class="card"><h3>Our Motto</h3><p><b>'+esc(SCHOOL.motto)+'</b></p></div>'+
  '<div class="card"><h3>Our Mission</h3><p>To produce balanced students with moral and academic excellence, able to be of great service to the nation.</p></div>'+
  '<div class="card"><h3>Our Vision</h3><p>To be a school of world class standard offering qualitative education to every child entrusted to us.</p></div>'+
  '</div>'+
  '<section class="block"><h2>Leadership and Facilities</h2>'+emptyBox("Leadership names, crest and facility details to be supplied and verified by the school before publishing.")+'</section>');
}
function pageAcademics(){
  chrome("academics",
  '<section class="block"><h2>Academics</h2><p>QRC offers junior and senior secondary education. Class structure, subject list and term dates below are editable by the school admin once confirmed.</p></section>'+
  '<div class="grid">'+
  '<div class="card"><h3>Junior Secondary (JSS1 to JSS3)</h3><p>Foundation subjects in English, Mathematics, Sciences, Humanities and Vocational studies, leading to the Junior Secondary Certificate Examination.</p></div>'+
  '<div class="card"><h3>Senior Secondary (SS1 to SS3)</h3><p>Science, Arts and Commercial pathways preparing students for WAEC and NECO SSCE examinations.</p></div>'+
  '<div class="card"><h3>Co-curricular Activities</h3><p>Sports, cultural activities, societies and service programmes. Details to be confirmed by the school.</p></div>'+
  '</div>'+
  '<section class="block"><h2>Term Calendar</h2><div id="acad-events">'+emptyBox("Term dates will be published here by the school.")+'</div></section>');
  loadPublicLists();
}
function admissionSessions(){
  var now=new Date(), y=now.getMonth()>=8?now.getFullYear():now.getFullYear()-1, out=[];
  for(var i=0;i<3;i++) out.push((y+i)+"/"+(y+i+1));
  return out;
}
function admField(id,label,inner,full){
  return '<div class="adm-field'+(full?' adm-full':'')+'"><label for="'+id+'">'+label+'</label>'+inner+'</div>';
}
function admInput(id,attrs){return '<input id="'+id+'" '+(attrs||'')+'>';}
function admSelect(id,options,attrs){
  return '<select id="'+id+'" '+(attrs||'')+'><option value="">Select</option>'+
    options.map(function(o){return '<option value="'+esc(o)+'">'+esc(o)+'</option>';}).join("")+'</select>';
}
/* Admission-number checks (migration 007). The RPCs return only
   true/false, never another student's record. If 007 has not been
   run yet the function is missing; other errors fail closed. */
function rpcFunctionMissing(error){
  return !!error && (error.code==="PGRST202" || error.code==="42883" ||
    /could not find the function|function .* does not exist/i.test(error.message||""));
}
function pageAdmissions(){
  var steps=[
    ["1","Call or Visit","Call the school office or visit us at St Edward\u2019s Catholic Church, Eziowelle, to ask about admission into junior and senior secondary classes."],
    ["2","Apply Online","Complete the application form below with the student\u2019s details, Science or Arts choice, parent or guardian details and a passport photograph."],
    ["3","Assessment","The school office will contact the parent or guardian with the next steps, including any assessment and documents required."],
    ["4","Resume","Successful candidates complete registration as directed by the school office and resume for the session and term applied for."]
  ];
  chrome("admissions",
  '<section class="adm-hero"><p class="eyebrow">Admissions</p>'+
  '<h1>Apply for Admission</h1>'+
  '<p class="adm-intro">Queen of the Rosary Comprehensive Secondary School, Eziowelle admits students into junior and senior secondary classes (JSS 1 to SS 3). Complete the online application below, or call or visit the school office for guidance. Confirm fees and payment details directly with the school office; do not pay any fee to a personal account.</p></section>'+
  '<section class="adm-steps" aria-label="How admission works">'+
    steps.map(function(st,i){
      return '<article class="adm-step'+(i===3?' adm-step-highlight':'')+'"><span class="adm-step-num" aria-hidden="true">'+st[0]+'</span><h2>'+st[1]+'</h2><p>'+st[2]+'</p></article>';
    }).join("")+
  '</section>'+
  '<section class="adm-form-wrap"><div class="adm-form-card">'+
  '<div class="adm-form-head"><img class="adm-crest" src="'+(window.QRC_LOGO||"")+'" alt="QRC school crest">'+
  '<p class="adm-school-name">'+esc(SCHOOL.name)+', Eziowelle</p>'+
  '<p class="adm-contact-line">'+esc(SCHOOL.place)+' &middot; <a href="tel:'+SCHOOL.phone.replace(/\s/g,"")+'">'+esc(SCHOOL.phone)+'</a></p>'+
  '<h2>Student Admission Application</h2></div>'+
  '<div class="adm-notice">Your online application will be received by the school office. The office will contact the parent or guardian on the phone number provided with the next steps. Please check every detail carefully before submitting.</div>'+
  '<div id="adm-msg" aria-live="polite"></div>'+
  '<form id="adm-form" novalidate>'+
    '<fieldset class="adm-group"><legend>Student Details</legend><div class="adm-grid">'+
      admField("adm-first","First name *",admInput("adm-first",'required maxlength="80" autocomplete="given-name"'))+
      admField("adm-middle","Middle name",admInput("adm-middle",'maxlength="80" autocomplete="additional-name"'))+
      admField("adm-last","Last name *",admInput("adm-last",'required maxlength="80" autocomplete="family-name"'))+
      admField("adm-gender","Gender *",admSelect("adm-gender",["Female","Male"],"required"))+
      admField("adm-dob","Date of birth *",admInput("adm-dob",'type="date" required'))+
    '</div></fieldset>'+
    '<fieldset class="adm-group"><legend>Requested Placement</legend><div class="adm-grid">'+
      admField("adm-class","Preferred class *",admSelect("adm-class",["JSS 1","JSS 2","JSS 3","SS 1","SS 2","SS 3"],"required"))+
      admField("adm-track","Science or Arts *",admSelect("adm-track",["Science","Arts"],"required"))+
      admField("adm-session","Academic session *",admSelect("adm-session",admissionSessions(),"required"))+
      admField("adm-term","Term *",admSelect("adm-term",["First Term","Second Term","Third Term"],"required"))+
    '</div></fieldset>'+
    '<fieldset class="adm-group"><legend>Parent / Guardian Details</legend><div class="adm-grid">'+
      admField("adm-guardian","Parent / guardian name *",admInput("adm-guardian",'required maxlength="120" autocomplete="name"'))+
      admField("adm-phone","Phone number *",admInput("adm-phone",'type="tel" required maxlength="30" inputmode="tel" autocomplete="tel"'))+
      admField("adm-email","Email address",admInput("adm-email",'type="email" maxlength="160" autocomplete="email"'))+
      admField("adm-address","Residential address *",'<textarea id="adm-address" required maxlength="500" rows="3" autocomplete="street-address"></textarea>',true)+
    '</div></fieldset>'+
    '<fieldset class="adm-group"><legend>Passport Photograph</legend>'+
      admField("adm-passport","Passport photograph *",admInput("adm-passport",'type="file" required accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"')+
        '<small class="adm-help">Upload a clear passport photograph of the student. The photograph is stored privately for the school office.</small>',true)+
      '<div id="adm-passport-preview" class="adm-passport-preview" hidden></div>'+
    '</fieldset>'+
    '<div id="adm-summary" class="adm-summary" hidden></div>'+
    '<div class="adm-actions">'+
      '<button class="btn alt" type="button" id="adm-check">Check Details</button>'+
      '<button class="btn" type="submit" id="adm-submit" disabled>Submit Application</button>'+
    '</div>'+
  '</form></div></section>');
  var form=document.getElementById("adm-form");
  document.getElementById("adm-check").addEventListener("click",checkAdmissionDetails);
  form.addEventListener("submit",submitAdmission);
  form.addEventListener("input",function(){
    var submit=document.getElementById("adm-submit"), summary=document.getElementById("adm-summary");
    if(submit&&!submit.disabled){submit.disabled=true;}
    if(summary&&!summary.hidden) summary.innerHTML='<p class="adm-summary-note">Details changed. Please tap Check Details again before submitting.</p>';
  });
  document.getElementById("adm-passport").addEventListener("change",previewPassport);
}
function admissionData(){
  return {
    first:val("adm-first"),middle:val("adm-middle"),last:val("adm-last"),
    gender:val("adm-gender"),dob:val("adm-dob"),classApplying:val("adm-class"),
    track:val("adm-track"),session:val("adm-session"),term:val("adm-term"),
    guardian:val("adm-guardian"),phone:val("adm-phone"),email:val("adm-email"),
    address:val("adm-address")
  };
}
function validateAdmission(){
  var form=document.getElementById("adm-form"), msg=document.getElementById("adm-msg");
  var d=admissionData(), file=document.getElementById("adm-passport").files[0];
  function fail(text,id){
    msg.innerHTML='<div class="msg err">'+esc(text)+'</div>';
    var el=id&&document.getElementById(id); if(el){el.focus();el.scrollIntoView({behavior:"smooth",block:"center"});}
    return null;
  }
  if(!form.checkValidity()){
    var bad=form.querySelector(":invalid");
    return fail("Please complete every required field marked with * correctly.",bad&&bad.id);
  }
  if(!d.first||!d.last) return fail("Please enter the student\u2019s first and last names.","adm-first");
  var dob=new Date(d.dob+"T00:00:00");
  if(isNaN(dob)||dob>=new Date()) return fail("Please enter a valid date of birth in the past.","adm-dob");
  if(d.phone.replace(/\D/g,"").length<7) return fail("Please enter a valid parent or guardian phone number.","adm-phone");
  var fileErr=imageFileError(file,"passport photograph");
  if(fileErr) return fail(file?fileErr:"Please upload the student\u2019s passport photograph.","adm-passport");
  msg.innerHTML="";
  return {data:d,file:file};
}
function checkAdmissionDetails(){
  var checked=validateAdmission(); if(!checked) return;
  var d=checked.data;
  var rows=[
    ["Student name",[d.first,d.middle,d.last].filter(Boolean).join(" ")],
    ["Gender",d.gender],["Date of birth",d.dob],
    ["Preferred class",d.classApplying],["Science or Arts",d.track],
    ["Academic session",d.session],["Term",d.term],
    ["Parent / guardian",d.guardian],["Phone number",d.phone],
    ["Email address",d.email||"Not provided"],["Residential address",d.address],
    ["Passport photograph",checked.file.name]
  ];
  var summary=document.getElementById("adm-summary");
  summary.hidden=false;
  summary.innerHTML='<h3>Check Your Details</h3><dl>'+
    rows.map(function(r){return '<div><dt>'+esc(r[0])+'</dt><dd>'+esc(r[1])+'</dd></div>';}).join("")+
    '</dl><p class="adm-summary-note">If everything is correct, tap Submit Application. If anything is wrong, correct it and tap Check Details again.</p>';
  document.getElementById("adm-submit").disabled=false;
  summary.scrollIntoView({behavior:"smooth",block:"center"});
}
/* Compressed passport is prepared silently on selection and reused
   on submit; only the small JPEG blob is ever uploaded. */
var admPassportCache={file:null,promise:null,url:""};
function compressedPassport(file){
  if(admPassportCache.file!==file){
    admPassportCache.file=file;
    admPassportCache.promise=compressImage(file,{maxSize:300,quality:0.82,targetKB:80,label:"passport photograph"});
  }
  return admPassportCache.promise;
}
function previewPassport(){
  var input=document.getElementById("adm-passport"), box=document.getElementById("adm-passport-preview");
  var file=input.files&&input.files[0];
  if(admPassportCache.url){URL.revokeObjectURL(admPassportCache.url);admPassportCache.url="";}
  admPassportCache.file=null; admPassportCache.promise=null;
  if(!file||imageFileError(file,"passport photograph")){box.hidden=true;box.innerHTML="";return;}
  compressedPassport(file).then(function(blob){
    if(input.files[0]!==file) return;
    admPassportCache.url=URL.createObjectURL(blob);
    box.hidden=false;
    box.innerHTML='<img src="'+admPassportCache.url+'" alt="Selected passport photograph preview"><span>'+esc(file.name)+'</span>';
  },function(err){
    if(input.files[0]!==file) return;
    box.hidden=true;box.innerHTML="";
    document.getElementById("adm-msg").innerHTML='<div class="msg err">'+esc(err.message)+'</div>';
  });
}
function admissionReference(){
  var chars="ABCDEFGHJKLMNPQRSTUVWXYZ23456789", code="";
  var buf=new Uint8Array(6);
  if(window.crypto&&crypto.getRandomValues) crypto.getRandomValues(buf);
  else for(var i=0;i<6;i++) buf[i]=Math.floor(Math.random()*256);
  for(var j=0;j<6;j++) code+=chars[buf[j]%chars.length];
  return "QRC-ADM-"+new Date().getFullYear()+"-"+code;
}
function admissionUuid(){
  if(window.crypto&&crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g,function(c){
    var r=Math.random()*16|0,v=c==="x"?r:(r&0x3|0x8);return v.toString(16);
  });
}
function submitAdmission(e){
  e.preventDefault();
  var msg=document.getElementById("adm-msg");
  var checked=validateAdmission(); if(!checked) return;
  if(!configured){
    msg.innerHTML='<div class="msg info">Online submission is not switched on yet. Please contact the school office on '+esc(SCHOOL.phone)+' or through the Facebook page.</div>';
    return;
  }
  var d=checked.data, reference=admissionReference();
  var submit=document.getElementById("adm-submit"), check=document.getElementById("adm-check");
  submit.disabled=true; check.disabled=true; submit.textContent="Checking...";
  msg.innerHTML='<div class="msg info">Checking our records. Please wait...</div>';
  /* Cross-check first: an existing/registered student (or a child
     with a live application) cannot apply again and end up with a
     second admission number. Boolean-only RPC, no record is shown. */
  sb.rpc("check_existing_student",{
    p_full_name:[d.first,d.middle,d.last].filter(Boolean).join(" "),
    p_dob:d.dob||null,p_guardian_phone:d.phone,p_email:d.email||null
  }).then(function(r){
    if(r.data===true){
      submit.disabled=false; check.disabled=false; submit.textContent="Submit Application";
      msg.innerHTML='<div class="msg err">Our records show this student is already registered with the school, or already has an admission application. A student cannot have two admission numbers. Please sign in on the Portal, or contact the school office on '+esc(SCHOOL.phone)+' if you believe this is a mistake.</div>';
      msg.scrollIntoView({behavior:"smooth",block:"center"});
      return;
    }
    if(r.error && !rpcFunctionMissing(r.error)){
      submit.disabled=false; check.disabled=false; submit.textContent="Submit Application";
      msg.innerHTML='<div class="msg err">We could not check our records just now. Please try again, or contact the school office on '+esc(SCHOOL.phone)+'.</div>';
      return;
    }
    proceedAdmission();
  },function(){
    submit.disabled=false; check.disabled=false; submit.textContent="Submit Application";
    msg.innerHTML='<div class="msg err">We could not check our records just now. Please check your connection and try again, or contact the school office on '+esc(SCHOOL.phone)+'.</div>';
  });
  function proceedAdmission(){
  submit.textContent="Submitting...";
  msg.innerHTML='<div class="msg info">Sending your application. Please wait...</div>';
  var passportPath=null, passportStored=false, passportReadError=null;
  function finish(ok,note){
    submit.textContent="Submit Application"; check.disabled=false;
    if(ok){
      msg.innerHTML='<div class="msg ok"><strong>Application received.</strong> Thank you. Your application reference is <strong>'+esc(reference)+'</strong>. Please keep it safe. The school office will contact the parent or guardian on '+esc(d.phone)+' with the next steps.'+(note?' '+esc(note):'')+'</div>';
      e.target.reset();
      var summary=document.getElementById("adm-summary"); summary.hidden=true; summary.innerHTML="";
      var preview=document.getElementById("adm-passport-preview"); preview.hidden=true; preview.innerHTML="";
      submit.disabled=true;
      msg.scrollIntoView({behavior:"smooth",block:"center"});
    }else{
      submit.disabled=false;
      msg.innerHTML='<div class="msg err">Could not submit your application. Please check your connection and try again, or contact the school office on '+esc(SCHOOL.phone)+'.</div>';
    }
  }
  function legacyInsert(note){
    var details=[
      "Reference: "+reference,
      "Student: "+[d.first,d.middle,d.last].filter(Boolean).join(" "),
      "Gender: "+d.gender,"Date of birth: "+d.dob,
      "Preferred class: "+d.classApplying,"Science or Arts: "+d.track,
      "Academic session: "+d.session,"Term: "+d.term,
      "Guardian email: "+(d.email||"Not provided"),
      "Residential address: "+d.address,
      passportPath?("Passport path: "+passportPath):"Passport photograph: to be provided to the school office"
    ].join("\n");
    sb.from("admission_applications").insert({
      guardian_name:d.guardian,phone:d.phone,
      child_name:[d.first,d.middle,d.last].filter(Boolean).join(" "),
      class_applying:d.classApplying,message:details
    }).then(function(r){finish(!r.error,note);},function(){finish(false);});
  }
  compressedPassport(checked.file).catch(function(err){passportReadError=err;throw err;}).then(function(blob){
    passportPath="admissions/"+admissionUuid()+".jpg";
    return sb.storage.from("student-documents").upload(passportPath,blob,{contentType:"image/jpeg",upsert:false})
      .then(function(r){
        if(r.error) throw r.error;
        passportStored=true;
      });
  }).then(function(){
    var row={
      guardian_name:d.guardian,phone:d.phone,
      child_name:[d.first,d.middle,d.last].filter(Boolean).join(" "),
      class_applying:d.classApplying,
      first_name:d.first,middle_name:d.middle||null,last_name:d.last,
      gender:d.gender,date_of_birth:d.dob,preferred_class:d.classApplying,
      science_or_arts:d.track,academic_session:d.session,term:d.term,
      guardian_email:d.email||null,residential_address:d.address,
      passport_path:passportStored?passportPath:null,
      application_reference:reference,status:"new"
    };
    return sb.from("admission_applications").insert(row).then(function(r){
      if(r.error) throw r.error;
      finish(true,passportStored?"":"Please bring the student\u2019s passport photograph to the school office.");
    });
  }).catch(function(){
    if(passportReadError){
      submit.textContent="Submit Application";check.disabled=false;submit.disabled=false;
      msg.innerHTML='<div class="msg err">'+esc(passportReadError.message)+'</div>';
      document.getElementById("adm-passport").focus();
      return;
    }
    /* Before migration 005 is run (new columns / private passport
       upload policy), still save the application in the original
       columns so no application is lost. */
    legacyInsert(passportStored?"":"Please bring the student\u2019s passport photograph to the school office.");
  });
  }
}
function val(id){var el=document.getElementById(id);return el?el.value.trim():"";}
function pageNews(){
  chrome("news",'<section class="block"><h2>News and Announcements</h2><div id="news-list">'+emptyBox("No announcements published yet.")+'</div></section>');
  loadPublicLists();
}
function pageEvents(){
  chrome("events",'<section class="block"><h2>Events and School Calendar</h2><div id="events-list">'+emptyBox("No events published yet.")+'</div></section>');
  loadPublicLists();
}
function pageGallery(){
  chrome("gallery",'<section class="block"><h2>Gallery</h2><p>Photos from school life, from the school Facebook page.</p><div id="gallery-list"></div></section>');
  pagerReset("gallery");
  var dbRows=null;
  function renderGallery(){
    var box=document.getElementById("gallery-list"); if(!box) return;
    if(dbRows&&dbRows.length){
      var start=(pagerPage("gallery",dbRows.length)-1)*PAGE_SIZE;
      box.innerHTML='<div class="gallery">'+pagerSlice("gallery",dbRows).map(function(g,i){
        return '<figure class="gallery-item" tabindex="0" role="button" data-gallery-source="db" data-gallery-index="'+(start+i)+'" aria-label="View photo: '+esc(g.caption||"School photo")+'" style="margin:0"><img src="'+esc(g.image_url)+'" alt="'+esc(g.caption||"School photo")+'" loading="lazy" style="border-radius:14px;aspect-ratio:4/3;object-fit:cover;width:100%"><figcaption class="sans" style="font-size:.88rem">'+esc(g.caption||"")+'</figcaption></figure>';
      }).join("")+"</div>"+pagerHtml("gallery",dbRows.length);
    }else{
      var items=(window.QRC_GALLERY||[]).slice(0,12);
      var start2=(pagerPage("gallery",items.length)-1)*PAGE_SIZE;
      box.innerHTML='<div class="gallery">'+pagerSlice("gallery",items).map(function(g,i){
        return '<figure class="ph gallery-item" tabindex="0" role="button" data-gallery-source="placeholder" data-gallery-index="'+(start2+i)+'" aria-label="View photo: '+esc(g.caption)+'"><img src="'+g.src+'" alt="'+esc(g.caption)+'" loading="lazy"><figcaption>'+esc(g.caption)+'</figcaption></figure>';
      }).join("")+"</div>"+pagerHtml("gallery",items.length);
    }
    setupGallery();
    pagerBind(box,"gallery",renderGallery);
  }
  renderGallery();
  if(configured){
    sb.from("gallery_items").select("image_url,caption,category").eq("is_public",true).order("created_at",{ascending:false}).limit(200)
    .then(function(r){
      if(r.data&&r.data.length){
        galleryDbItems=r.data.map(function(g){return {src:g.image_url,caption:g.caption||""};});
        dbRows=r.data; pagerReset("gallery"); renderGallery();
      }
    });
  }
}
function pageContact(){
  chrome("contact",
  '<section class="block"><h2>Contact the School</h2><div class="grid">'+
  '<div class="card"><h3>Address</h3><p>'+esc(SCHOOL.place)+'</p></div>'+
  '<div class="card"><h3>Phone</h3><p><a href="tel:'+SCHOOL.phone.replace(/\s/g,"")+'">'+SCHOOL.phone+'</a><br><small>From public listing, school to verify.</small></p></div>'+
  '<div class="card"><h3>Online</h3><p><a href="'+SCHOOL.facebook+'" target="_blank" rel="noopener">School Facebook page</a><br>Email and office hours to be supplied by the school.</p></div>'+
  '</div></section>');
}
/* Homepage carousels (Latest Announcements auto-moving right to left,
   Upcoming Events swipe/drag scroll-snap). Scoped to #home-news and
   #home-events only; News, Events and Academics pages keep the grid. */
function carouselTone(i){return i%2===0?"is-wine":"is-white";}
function announcementCard(n,i,hidden){
  return '<article class="card carousel-card '+carouselTone(i)+'"'+(hidden?' aria-hidden="true"':"")+'>'+
    '<span class="tag rose">'+esc(n.category||"Announcement")+'</span><h3>'+esc(n.title)+'</h3>'+
    '<p>'+esc((n.body||"").slice(0,220))+'</p>'+
    '<small class="carousel-meta">'+esc((n.published_at||n.created_at||"").slice(0,10))+'</small></article>';
}
function homeAnnouncementsHtml(rows){
  /* Repeat the set inside each half so a half is always wide enough to
     fill the screen and has an even card count (alternating wine/white
     then lines up at the loop seam). The track is two identical halves,
     so translating it by -50% loops seamlessly right to left. */
  var repeats=1;
  while((rows.length*repeats)%2!==0||rows.length*repeats<4) repeats++;
  var halfCount=rows.length*repeats, half="";
  for(var p=0;p<halfCount;p++) half+=announcementCard(rows[p%rows.length],p,p>=rows.length);
  var duration=Math.max(26,halfCount*7);
  return '<div class="ann-carousel" role="region" aria-roledescription="carousel" aria-label="Latest announcements" tabindex="0">'+
    '<div class="ann-track" style="animation-duration:'+duration+'s">'+
    '<div class="ann-half">'+half+'</div>'+
    '<div class="ann-half" aria-hidden="true">'+half+'</div>'+
    '</div></div>';
}
function setupAnnCarouselPause(root){
  var box=root.querySelector(".ann-carousel");
  if(!box) return;
  ["pointerdown","touchstart"].forEach(function(t){
    box.addEventListener(t,function(){box.classList.add("paused");},{passive:true});
  });
  ["pointerup","pointercancel","pointerleave","touchend","touchcancel"].forEach(function(t){
    box.addEventListener(t,function(){box.classList.remove("paused");},{passive:true});
  });
}
function eventCard(ev,i){
  var d=new Date(ev.starts_at), valid=!isNaN(d.getTime());
  var badge=valid
    ? '<span class="event-date"><b>'+esc(d.toLocaleDateString("en-GB",{day:"numeric",timeZone:"Africa/Lagos"}))+'</b><span>'+esc(d.toLocaleDateString("en-GB",{month:"short",timeZone:"Africa/Lagos"}))+'</span></span>'
    : '<span class="event-date"><b>'+esc((ev.starts_at||"").slice(8,10)||"--")+'</b><span>'+esc((ev.starts_at||"").slice(0,7))+'</span></span>';
  var when=valid
    ? d.toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short",year:"numeric",timeZone:"Africa/Lagos"})+
      " · "+d.toLocaleTimeString("en-GB",{hour:"numeric",minute:"2-digit",timeZone:"Africa/Lagos"})
    : (ev.starts_at||"").slice(0,10);
  return '<article class="card carousel-card event-card '+carouselTone(i)+'">'+badge+
    '<h3>'+esc(ev.title)+'</h3><p>'+esc((ev.description||"").slice(0,220))+'</p>'+
    '<small class="carousel-meta">'+esc(when)+(ev.venue?'<br>'+esc(ev.venue):"")+'</small></article>';
}
function homeEventsHtml(rows){
  return '<div class="events-carousel-wrap">'+
    '<div class="events-controls">'+
    '<button type="button" class="events-arrow" data-events-prev aria-label="Previous events">&#8249;</button>'+
    '<button type="button" class="events-arrow" data-events-next aria-label="Next events">&#8250;</button>'+
    '</div>'+
    '<div class="events-carousel" role="region" aria-roledescription="carousel" aria-label="Upcoming events, slide sideways to see more" tabindex="0">'+
    '<div class="events-track">'+rows.map(eventCard).join("")+'</div>'+
    '</div></div>';
}
function setupEventsCarousel(root){
  var scroller=root.querySelector(".events-carousel");
  if(!scroller) return;
  var reduced=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  function step(dir){
    var card=scroller.querySelector(".event-card");
    var amount=card?card.getBoundingClientRect().width+20:320;
    scroller.scrollBy({left:dir*amount,behavior:reduced?"auto":"smooth"});
  }
  var prev=root.querySelector("[data-events-prev]"), next=root.querySelector("[data-events-next]");
  if(prev) prev.addEventListener("click",function(){step(-1);});
  if(next) next.addEventListener("click",function(){step(1);});
  /* Mouse drag to slide (touch uses native swipe scrolling). */
  var dragging=false,startX=0,startScroll=0;
  scroller.addEventListener("pointerdown",function(e){
    if(e.pointerType!=="mouse") return;
    dragging=true;startX=e.clientX;startScroll=scroller.scrollLeft;
    scroller.classList.add("dragging");
    if(scroller.setPointerCapture) scroller.setPointerCapture(e.pointerId);
  });
  scroller.addEventListener("pointermove",function(e){
    if(!dragging) return;
    scroller.scrollLeft=startScroll-(e.clientX-startX);
  });
  ["pointerup","pointercancel"].forEach(function(t){
    scroller.addEventListener(t,function(){dragging=false;scroller.classList.remove("dragging");});
  });
}

/* ---------- parent reviews (homepage carousel) ---------- */
function starsHtml(rating){
  var r=Math.max(0,Math.min(5,parseInt(rating,10)||0)), out="";
  for(var i=1;i<=5;i++) out+='<span class="star'+(i<=r?" on":"")+'" aria-hidden="true">&#9733;</span>';
  return '<span class="stars" role="img" aria-label="'+r+' out of 5 stars">'+out+'</span>';
}
function initialsOf(name){
  var parts=String(name||"P").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]||"P")[0]+(parts.length>1?parts[parts.length-1][0]:"")).toUpperCase();
}
function avatarHtml(url,name,cls){
  if(url) return '<img class="'+(cls||"review-avatar")+'" src="'+esc(url)+'" alt="" loading="lazy">';
  return '<span class="'+(cls||"review-avatar")+' review-avatar-fallback" aria-hidden="true">'+esc(initialsOf(name))+'</span>';
}
function reviewCard(r,hidden){
  return '<article class="review-card"'+(hidden?' aria-hidden="true"':"")+'>'+
    starsHtml(r.rating)+
    '<p class="review-body">&ldquo;'+esc(r.body)+'&rdquo;</p>'+
    '<div class="review-person">'+avatarHtml(r.avatar_url,r.reviewer_name)+
    '<span><b>'+esc(r.reviewer_name||"QRC Parent")+'</b><small>Parent</small></span></div></article>';
}
function loadParentReviews(){
  var box=document.getElementById("home-reviews"); if(!box||!configured) return;
  sb.from("parent_reviews").select("reviewer_name,avatar_url,rating,body,created_at")
    .eq("status","published").order("created_at",{ascending:false}).limit(30)
  .then(function(r){
    var el=document.getElementById("home-reviews"); if(!el) return;
    if(r.error||!r.data||!r.data.length){
      el.innerHTML='<p class="reviews-empty">Parent reviews will appear here. Parents can write a review from the Parent Portal.</p>';
      return;
    }
    var rows=r.data, repeats=1;
    while(rows.length*repeats<4) repeats++;
    var halfCount=rows.length*repeats, half="";
    for(var i=0;i<halfCount;i++) half+=reviewCard(rows[i%rows.length],i>=rows.length);
    var duration=Math.max(28,halfCount*8);
    el.innerHTML='<div class="reviews-carousel" role="region" aria-roledescription="carousel" aria-label="Parent reviews" tabindex="0">'+
      '<div class="reviews-track" style="animation-duration:'+duration+'s">'+
      '<div class="reviews-half">'+half+'</div>'+
      '<div class="reviews-half" aria-hidden="true">'+half+'</div></div></div>';
    var car=el.querySelector(".reviews-carousel");
    ["pointerdown","touchstart"].forEach(function(t){car.addEventListener(t,function(){car.classList.add("paused");},{passive:true});});
    ["pointerup","pointercancel","pointerleave","touchend","touchcancel"].forEach(function(t){car.addEventListener(t,function(){car.classList.remove("paused");},{passive:true});});
  });
}
/* Profile picture for every role (student, teacher, parent, admin):
   silently compressed to a small square JPEG in the browser, then
   uploaded to school-media/avatars/<uid>/avatar.jpg and saved as
   profiles.avatar_url. Original file is never uploaded.
   Returns a Promise of the public URL (cache-busted). */
function uploadAvatar(file,userId){
  return compressImage(file,{maxSize:256,quality:0.82,targetKB:60,label:"profile picture"})
  .then(function(blob){
    var path="avatars/"+userId+"/avatar.jpg";
    return sb.storage.from("school-media").upload(path,blob,{contentType:"image/jpeg",upsert:true})
    .then(function(r){
      if(r.error) throw r.error;
      var pub=sb.storage.from("school-media").getPublicUrl(path);
      var publicUrl=(pub.data&&pub.data.publicUrl||"")+"?v="+Date.now();
      return sb.from("profiles").update({avatar_url:publicUrl}).eq("id",userId).then(function(r2){
        if(r2.error) throw r2.error;
        /* keep the public review card picture in sync (parents) */
        return sb.from("parent_reviews").update({avatar_url:publicUrl}).eq("parent_id",userId)
          .then(function(){return publicUrl;},function(){return publicUrl;});
      });
    });
  });
}
/* Shared profile-picture card + silent compressed preview, used by
   My Profile (all roles) and the parent Write a Review page. */
function avatarCardHtml(name,avatar){
  return '<div class="card" style="margin-bottom:1rem"><h3>Profile Picture</h3><div id="avatar-msg"></div>'+
  '<div class="avatar-row"><span id="avatar-preview">'+avatarHtml(avatar,name,"review-avatar big")+'</span>'+
  '<span><label for="avatar-file">Choose a picture</label>'+
  '<input id="avatar-file" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif">'+
  '<p style="margin:.6rem 0 0"><button class="btn small" type="button" id="avatar-btn">Upload Picture</button></p></span></div></div>';
}
function setupAvatarUpload(name,successNote){
  var input=document.getElementById("avatar-file");
  if(!input) return;
  var previewUrl="";
  input.addEventListener("change",function(){
    var file=input.files&&input.files[0];
    if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl="";}
    if(!file||imageFileError(file,"profile picture")) return;
    compressImage(file,{maxSize:256,quality:0.82,targetKB:60,label:"profile picture"})
    .then(function(blob){
      if(input.files[0]!==file) return;
      previewUrl=URL.createObjectURL(blob);
      document.getElementById("avatar-preview").innerHTML=
        '<img class="review-avatar big" src="'+previewUrl+'" alt="Selected profile picture preview">';
    },function(err){
      if(input.files[0]!==file) return;
      document.getElementById("avatar-msg").innerHTML='<div class="msg err">'+esc(err.message)+'</div>';
    });
  });
  document.getElementById("avatar-btn").addEventListener("click",function(){
    var file=input.files&&input.files[0], msg=document.getElementById("avatar-msg"), btn=this;
    var err=imageFileError(file,"profile picture");
    if(err){msg.innerHTML='<div class="msg err">'+esc(file?err:"Choose a picture first.")+'</div>';return;}
    btn.disabled=true; msg.innerHTML='<div class="msg info">Uploading picture...</div>';
    uploadAvatar(file,state.user.id).then(function(url){
      btn.disabled=false;
      if(state.profile) state.profile.avatar_url=url;
      document.getElementById("avatar-preview").innerHTML=avatarHtml(url,name,"review-avatar big");
      msg.innerHTML='<div class="msg ok">Profile picture saved.'+(successNote?" "+esc(successNote):"")+'</div>';
    },function(e){
      btn.disabled=false;
      msg.innerHTML='<div class="msg err">Could not upload picture. '+(e&&e.message?esc(e.message):"Please try again.")+'</div>';
    });
  });
}
/* Student's own admission number (dashboard + My Profile). */
function admissionNumberHtml(number){
  return number
    ? '<p class="sans" style="margin:0">Admission number<br><b style="font-size:1.25rem;color:#7a1230">'+esc(number)+'</b></p>'
    : '<p class="sans" style="margin:0"><b>Admission number pending</b><br>The school office will assign your admission number. It will appear here once assigned.</p>';
}
function loadStudentAdmissionNumber(elId){
  var el=document.getElementById(elId); if(!el||!state.user) return;
  var meta=state.user.user_metadata||{};
  el.innerHTML=admissionNumberHtml(meta.admission_number||null);
  sb.from("student_details").select("admission_number,admission_number_status")
    .eq("user_id",state.user.id).maybeSingle().then(function(r){
      var box=document.getElementById(elId); if(!box) return;
      if(r.data) box.innerHTML=admissionNumberHtml(r.data.admission_number||null);
      else if(r.error){
        /* Before migration 007 the status column may not exist. */
        sb.from("student_details").select("admission_number")
          .eq("user_id",state.user.id).maybeSingle().then(function(r2){
            var b2=document.getElementById(elId);
            if(b2&&r2.data) b2.innerHTML=admissionNumberHtml(r2.data.admission_number||null);
          });
      }
    });
}
function pageProfile(){
  var name=(state.profile&&state.profile.full_name)||"";
  var avatar=state.profile&&state.profile.avatar_url;
  var role=primaryRole();
  portalChrome("profile",
    '<h2 class="sans">My Profile</h2>'+
    '<div class="card" style="margin-bottom:1rem"><p class="sans" style="margin:0"><b>'+esc(name||"QRC user")+'</b><br>'+
    esc(state.user?state.user.email:"")+'<br><span class="tag">'+esc((role||"").replace("_"," "))+'</span></p></div>'+
    (hasRole("student")?'<div class="card" id="student-admission-number" style="margin-bottom:1rem">'+admissionNumberHtml((state.user.user_metadata||{}).admission_number||null)+'</div>':"")+
    avatarCardHtml(name,avatar));
  if(hasRole("student")) loadStudentAdmissionNumber("student-admission-number");
  setupAvatarUpload(name,"");
}

function loadPublicLists(){
  if(!configured) return;
  function showPublicNews(rows){
    if(!rows||!rows.length) return false;
    var home=document.getElementById("home-news");
    if(home){home.innerHTML=homeAnnouncementsHtml(rows);setupAnnCarouselPause(home);}
    var list=document.getElementById("news-list");
    if(list){
      pagerReset("public-news");
      var renderNews=function(){
        list.innerHTML='<div class="grid">'+pagerSlice("public-news",rows).map(function(n){
          return '<article class="card"><span class="tag rose">'+esc(n.category||"Announcement")+'</span><h3>'+esc(n.title)+'</h3><p>'+esc((n.body||"").slice(0,220))+'</p><small>'+esc((n.published_at||n.created_at||"").slice(0,10))+'</small></article>';
        }).join("")+"</div>"+pagerHtml("public-news",rows.length);
        pagerBind(list,"public-news",renderNews);
      };
      renderNews();
    }
    return true;
  }
  sb.from("announcements").select("title,body,created_at").eq("status","published").eq("audience","all").order("created_at",{ascending:false}).limit(200)
  .then(function(r){
    if(showPublicNews(r.data)) return;
    sb.from("news_posts").select("title,body,category,published_at").eq("status","published").order("published_at",{ascending:false}).limit(200)
    .then(function(r2){ showPublicNews(r2.data); });
  });
  sb.from("events").select("title,description,starts_at,venue").eq("is_public",true).gte("starts_at",new Date().toISOString()).order("starts_at").limit(200)
  .then(function(r){
    if(!r.data||!r.data.length) return;
    var rows=r.data;
    var home=document.getElementById("home-events");
    if(home){home.innerHTML=homeEventsHtml(rows);setupEventsCarousel(home);}
    ["events-list","acad-events"].forEach(function(id){
      var el=document.getElementById(id); if(!el) return;
      var key="public-"+id; pagerReset(key);
      var renderEvents=function(){
        el.innerHTML='<div class="grid">'+pagerSlice(key,rows).map(function(ev){
          return '<article class="card"><span class="tag">'+esc((ev.starts_at||"").slice(0,10))+'</span><h3>'+esc(ev.title)+'</h3><p>'+esc(ev.description||"")+'</p><small>'+esc(ev.venue||"")+'</small></article>';
        }).join("")+"</div>"+pagerHtml(key,rows.length);
        pagerBind(el,key,renderEvents);
      };
      renderEvents();
    });
  });
}

/* ---------- result checking ---------- */
function pageResults(){
  chrome("results",
  '<div class="formcard"><h2 class="sans" style="margin-top:0">Check Result</h2>'+
  '<p>Enter your admission number, the session and term, and the result-checking code issued by the school. Each code works once only.</p><div id="res-msg"></div>'+
  '<form id="res-form"><label for="r-adm">Admission number</label><input id="r-adm" required autocomplete="off">'+
  '<div class="dash-filters">'+
  '<label for="r-session">Session<select id="r-session">'+resultCodeSessionOptions("2026/2027")+'</select></label>'+
  '<label for="r-term">Term<select id="r-term">'+termOptions("First Term")+'</select></label>'+
  '</div>'+
  '<label for="r-code">Result-checking code</label><input id="r-code" required autocomplete="off">'+
  '<p><button class="btn" type="submit" id="r-btn">View Result</button></p>'+'<p class="sans">No PIN? Collect a result checker PIN from the school office or call <a href="tel:08100495070">08100495070</a></p></form><div id="res-out"></div></div>');
  if(configured) dashSettings().then(function(st){
    var sess=document.getElementById("r-session"),term=document.getElementById("r-term");
    if(sess&&st.current_session){
      if(!Array.prototype.some.call(sess.options,function(o){return o.value===st.current_session;})){
        var opt=document.createElement("option");opt.textContent=st.current_session;sess.appendChild(opt);
      }
      sess.value=st.current_session;
    }
    if(term&&st.current_term) term.value=st.current_term;
  });
  document.getElementById("res-form").addEventListener("submit",function(e){
    e.preventDefault();
    var msg=document.getElementById("res-msg"), out=document.getElementById("res-out"), btn=document.getElementById("r-btn");
    if(!configured){msg.innerHTML='<div class="msg info">Result checking is not switched on yet. Please contact the school office.</div>';return;}
    btn.disabled=true; msg.innerHTML='<div class="msg info">Checking, please wait...</div>'; out.innerHTML="";
    /* Normalise exactly as the database does (migration 015):
       case and spaces in admission number / code do not matter. */
    var admIn=val("r-adm").toUpperCase().replace(/\s+/g,"");
    var codeIn=val("r-code").toUpperCase().replace(/\s+/g,"");
    var sessIn=val("r-session").replace(/\s+/g,"").replace("-","/");
    var termIn=val("r-term");
    sb.rpc("redeem_result_code",{p_admission_number:admIn,p_code:codeIn,
      p_session_name:sessIn,p_term_name:termIn}).then(function(r){
      /* Migration 009 not run yet: old two-argument function. */
      if(r.error&&/function|schema cache|Could not find/i.test(r.error.message||"")){
        return sb.rpc("redeem_result_code",{p_admission_number:admIn,p_code:codeIn});
      }
      return r;
    }).then(function(r){
      btn.disabled=false;
      if(r.error||!r.data||!r.data.ok){
        var reason=(r.data&&r.data.reason)||"";
        var text;
        if(reason==="result_not_published"){
          text='<b>Your code is valid and has NOT been used.</b> '+
            'No published result was found for that admission number in '+
            esc(sessIn)+' '+esc(termIn)+' yet. The teacher may have submitted '+
            'the scores, but Admin must still publish them under Results. '+
            'After publishing, try again with this same code.';
        }else if(reason==="code_used"){
          text='This code has already been used. Each code works once only. '+
            'Collect a new code from the school office.';
        }else if(reason==="code_revoked"){
          text='This code has been cancelled by the school. '+
            'Collect a new code from the school office.';
        }else if(reason==="code_expired"){
          text='This code has expired. Collect a new code from the school office.';
        }else{
          text='We could not verify that code. Please check: '+
            '(1) admission number exactly as assigned by the school, '+
            '(2) session and term are the same ones the code was generated for, '+
            '(3) code copied correctly, for example QRC-XXXXXX-XXXXXX. '+
            'If all are correct, the result may not be published yet: '+
            'contact the school office.';
        }
        msg.innerHTML='<div class="msg err">'+text+'</div>';return;
      }
      /* Fresh page with the result sheet + Download button. */
      msg.innerHTML='<div class="msg ok">Result verified. Opening your result sheet...</div>';
      var sheetData=r.data;
      function openSheet(saved){
        openResultSheet(sheetData,"#/results","Back to Check Result",saved);
      }
      /* Signed-in student: save this result to their dashboard first. */
      if(state.user&&hasRole("student")){
        sb.rpc("save_result_access",{
          p_admission_number:sheetData.admission_number,
          p_session_name:sheetData.session_name,
          p_term_name:sheetData.term_name
        }).then(function(sv){openSheet(!!(sv&&sv.data));},
                function(){openSheet(false);});
      }else{
        openSheet(false);
      }
    });
  });
}
/* Fresh result-sheet page (#/result-sheet). Snapshot is kept in
   sessionStorage so refresh still shows the sheet. */
function openResultSheet(d,backHref,backLabel,saved){
  try{
    sessionStorage.setItem("qrc_result_sheet",JSON.stringify({
      data:d||{},back_href:backHref||"#/results",
      back_label:backLabel||"Back",saved:!!saved}));
  }catch(e){}
  if(location.hash==="#/result-sheet") render(); else go("result-sheet");
}
function pageResultSheet(){
  var snap=null;
  try{snap=JSON.parse(sessionStorage.getItem("qrc_result_sheet")||"null");}catch(e){}
  if(!snap||!snap.data||!(snap.data.subjects||[]).length){
    chrome("results",
      '<div class="formcard"><h2 class="sans" style="margin-top:0">Result Sheet</h2>'+
      '<p>No result sheet is open. Check your result with your PIN first.</p>'+
      '<p><a class="btn" href="#/results">Check Result</a></p></div>');
    return;
  }
  var d=snap.data;
  chrome("results",
    '<div class="result-sheet-page">'+
    (snap.saved?'<div class="msg ok">Result verified and saved to your dashboard under My Results.</div>':"")+
    brandedResultHtml(d)+
    '<div class="result-sheet-actions noprint">'+
    '<button type="button" class="btn" id="download-result">Download / Print Result Sheet</button>'+
    '<a class="btn alt" href="'+esc(snap.back_href||"#/results")+'">'+
      esc(snap.back_label||"Back")+'</a>'+
    (state.user&&hasRole("student")&&snap.back_href!=="#/portal/my-results"
      ?'<a class="btn alt" href="#/portal/my-results">My Results</a>':"")+
    "</div></div>");
  document.getElementById("download-result").addEventListener("click",function(){
    printResultSheet(d);
  });
  window.scrollTo(0,0);
}


/* ---------- portal gateway (role-first, Divine Grace style) ---------- */
function portalIcon(kind){
  var paths={
    student:'<path d="M2.5 9.5 12 4l9.5 5.5L12 15z"/><path d="M6.5 12v4.2c0 1.6 2.5 3 5.5 3s5.5-1.4 5.5-3V12"/><path d="M21.5 9.5v5.5"/>',
    teacher:'<path d="M12 6.2C10 4.7 7.4 4.2 4 4.2v13.6c3.4 0 6 .5 8 2 2-1.5 4.6-2 8-2V4.2c-3.4 0-6 .5-8 2z"/><path d="M12 6.2v13.6"/>',
    parent:'<circle cx="9" cy="8" r="3.4"/><path d="M3.2 19.4c.7-3 2.9-4.6 5.8-4.6s5.1 1.6 5.8 4.6"/><circle cx="17" cy="9" r="2.6"/><path d="M16.4 14.9c2.3.2 3.9 1.7 4.5 4.2"/>',
    admin:'<path d="M12 3.2 19 6v5.6c0 4.4-2.9 7.4-7 9.2-4.1-1.8-7-4.8-7-9.2V6z"/><path d="m8.8 11.8 2.2 2.2 4.2-4.4"/>'
  };
  return '<svg class="portal-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(paths[kind]||paths.student)+"</svg>";
}
function pagePortalGateway(){
  if(state.user) return go("portal");
  var cards=[
    ["student","Student Portal","View your academic profile, results, learning materials, assignments and school information.",true],
    ["teacher","Teacher Portal","Manage your classes and subjects, enter student results, and share learning materials and assignments.",true],
    ["parent","Parent Portal","Follow your child's academic performance, attendance, assignments and school information.",true],
    ["admin","Administrator Portal","Manage students, teachers, results, classes, subjects and the entire school system.",false]
  ];
  chrome("",
  '<section class="portal-gateway"><div class="gateway-intro"><div class="eyebrow gateway-eyebrow">School Portal</div><h1 class="gateway-title">Who are you?</h1>'+
  '<p class="gateway-subline">Choose your portal to sign in or create an account.</p></div>'+
  '<div class="gateway-grid">'+cards.map(function(c){
    var label=c[1].replace(" Portal","");
    return '<article class="gateway-card">'+portalIcon(c[0])+'<h2>'+c[1]+'</h2><p>'+c[2]+'</p>'+
    '<div class="gateway-actions"><a class="btn" href="#/login/'+c[0]+'">'+label+' Login</a>'+
    (c[3]?'<a class="btn alt" href="#/register/'+c[0]+'">'+label+' Registration</a>':"")+'</div></article>';
  }).join("")+"</div></section>");
}

/* ---------- auth ---------- */
function setupScreen(){
  chrome("",'<div class="formcard"><h2 class="sans" style="margin-top:0">Portal Setup</h2>'+
  '<div class="msg info">The portal database is not connected yet.</div>'+
  '<ol class="sans"><li>Open the Supabase project for this school (aricdiah@gmail.com account).</li>'+
  '<li>Run <code>supabase/migrations/001_init.sql</code> in the SQL Editor.</li>'+
  '<li>Copy the project URL and publishable key into <code>js/config.js</code>.</li>'+
  '<li>Register the Super Admin account, then run the role SQL in the README.</li></ol>'+
  '<p><a href="#/">Back to home</a></p></div>');
}
function pageLogin(roleKey){
  if(!configured) return setupScreen();
  if(state.user) return go("portal");
  var roleLabels={student:"Student",teacher:"Teacher",parent:"Parent",admin:"Administrator"};
  var roleLabel=roleLabels[roleKey]||"";
  chrome("",
  '<div class="formcard"><div class="eyebrow">School Portal</div><h2 class="form-title">'+(roleLabel?roleLabel+" Login":"Portal Login")+'</h2>'+
  '<p>'+(roleLabel?"Sign in to your "+roleLabel.toLowerCase()+" account.":"Students, teachers, parents, admins and the Super Admin sign in here with the account created for them by the school.")+'</p><div id="li-msg"></div>'+
  '<form id="li-form"><label for="li-email">Email</label><input id="li-email" type="email" required autocomplete="username">'+
  '<label for="li-pass">Password</label><input id="li-pass" type="password" required autocomplete="current-password">'+
  '<p><button class="btn" type="submit" id="li-btn">Sign In</button></p></form>'+
  '<p class="sans"><a href="#" id="li-forgot">Forgot password?</a></p>'+
  '<hr><h3 class="sans">New to QRC?</h3><p>Students, teachers and parents can create an account here.</p>'+
  '<p><a class="btn alt" href="#/register'+((roleKey&&roleKey!=="admin")?"/"+roleKey:"")+'">Register</a> <a class="btn alt" href="#/portal-gateway">Who are you?</a></p></div>');
  document.getElementById("li-form").addEventListener("submit",function(e){
    e.preventDefault();
    var msg=document.getElementById("li-msg"),btn=document.getElementById("li-btn");
    btn.disabled=true;msg.innerHTML='<div class="msg info">Signing in...</div>';
    sb.auth.signInWithPassword({email:val("li-email"),password:document.getElementById("li-pass").value}).then(function(r){
      btn.disabled=false;
      if(r.error){msg.innerHTML='<div class="msg err">Sign in failed. Check your email and password.</div>';return;}
      loadSession().then(function(){go("portal");render();});
    });
  });
  document.getElementById("li-forgot").addEventListener("click",function(e){
    e.preventDefault();
    var email=val("li-email"),msg=document.getElementById("li-msg");
    if(!email){msg.innerHTML='<div class="msg err">Enter your email first, then tap Forgot password.</div>';return;}
    sb.auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname+"#/login"}).then(function(r){
      msg.innerHTML=r.error?'<div class="msg err">Could not send reset email.</div>':'<div class="msg ok">Password reset email sent. Check your inbox.</div>';
    });
  });
}
/* ---------- registration (role-specific pages, reference structure) ----------
   Clicking Student / Teacher / Parent Registration opens ONLY that
   role's form: no student/teacher/parent selector is shown on any
   registration page. Direct #/register (no role) goes to the portal
   gateway ("Who are you?") where the role is chosen. */
function regSelect(id, options, placeholder, attrs) {
  return '<select id="' + id + '" ' + (attrs || '') + '><option value="">' + esc(placeholder) + '</option>' +
    options.map(function (o) { return '<option value="' + esc(o) + '">' + esc(o) + '</option>'; }).join("") + '</select>';
}
function regCardHead(title, sub) {
  return '<div class="reg-head"><img class="reg-crest" src="' + (window.QRC_LOGO || "") + '" alt="QRC school crest">' +
    '<div><p class="reg-eyebrow">' + esc(SCHOOL.name) + ', Eziowelle</p>' +
    '<h1>' + esc(title) + '</h1><p class="reg-sub">' + esc(sub) + '</p></div></div>';
}
function regShell(title, sub, inner) {
  chrome("",
    '<div class="reg-wrap"><a class="reg-back" href="#/portal-gateway">&larr; All portals</a>' +
    '<section class="reg-card">' + regCardHead(title, sub) +
    '<div id="reg-msg" aria-live="polite"></div>' + inner +
    '<p class="sans reg-login-link">Already have an account? <a href="#/login">Portal Login</a></p>' +
    '</section></div>');
}
/* Upload an already-compressed square JPEG blob as the profile /
   passport picture and save it on the profile. */
function uploadAvatarBlob(blob, userId) {
  var path = "avatars/" + userId + "/avatar.jpg";
  return sb.storage.from("school-media").upload(path, blob, { contentType: "image/jpeg", upsert: true })
    .then(function (r) {
      if (r.error) throw r.error;
      var pub = sb.storage.from("school-media").getPublicUrl(path);
      var publicUrl = (pub.data && pub.data.publicUrl || "") + "?v=" + Date.now();
      return sb.from("profiles").update({ avatar_url: publicUrl }).eq("id", userId).then(function (r2) {
        if (r2.error) throw r2.error;
        return publicUrl;
      });
    });
}
/* Shared account creation. afterSession(userId) runs (best effort)
   when a session is returned; details also travel in user metadata
   so nothing is lost if email confirmation is required first. */
function finishSignup(role, meta, email, pass, afterSession, msg, btn, noSessionNote) {
  btn.disabled = true;
  msg.innerHTML = '<div class="msg info">Creating your ' + esc(role) + ' account...</div>';
  sb.auth.signUp({ email: email, password: pass, options: { data: meta } }).then(function (r) {
    if (r.error) {
      btn.disabled = false;
      msg.innerHTML = '<div class="msg err">' + esc(r.error.message || "Registration failed.") + '</div>';
      return;
    }
    if (r.data && r.data.session && r.data.user) {
      var uid = r.data.user.id;
      sb.from("user_roles").insert({ user_id: uid, role: role }).then(function () {
        msg.innerHTML = '<div class="msg ok">Account created. Signing you in...</div>';
        var done = function () { loadSession().then(function () { go("portal"); render(); }); };
        if (afterSession) { afterSession(uid).then(done, done); } else { done(); }
      });
    } else {
      btn.disabled = false;
      msg.innerHTML = '<div class="msg ok">Account created as ' + esc(role) +
        '. Check your email to confirm your account, then sign in on the Portal Login page.' +
        (noSessionNote ? ' ' + esc(noSessionNote) : '') + '</div>';
      window.scrollTo(0, 0);
    }
  });
}

function pageStudentRegister() {
  var thisYear = new Date().getFullYear();
  regShell("Student registration",
    "Create your QRC student portal account. Complete every section below; your passport photograph is required.",
    '<form id="reg-form" novalidate>' +
    '<fieldset class="reg-group"><legend>Student information</legend><div class="adm-grid">' +
      '<div class="adm-field adm-full"><label for="reg-photo">Passport photograph *</label>' +
        '<div class="reg-photo"><button type="button" class="reg-photo-preview" id="reg-photo-preview" aria-label="Choose passport photograph">' +
          '<span id="reg-photo-placeholder">Passport<br>photo</span></button>' +
        '<span><button type="button" class="btn alt" id="reg-photo-btn">Choose photo</button>' +
        '<small class="adm-help reg-photo-help">A clear passport photograph is required before you can submit.</small></span></div>' +
        '<input id="reg-photo" class="reg-file-hidden" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"></div>' +
      admField("reg-name", "Full name *", admInput("reg-name", 'required maxlength="120" autocomplete="name" placeholder="e.g. Adaeze Mary Okafor"'), true) +
      admField("reg-gender", "Gender *", regSelect("reg-gender", ["Female", "Male"], "Select gender", "required")) +
      admField("reg-dob", "Date of birth", admInput("reg-dob", 'type="date"')) +
      admField("reg-admission-year", "Admission year", admInput("reg-admission-year", 'type="number" min="1991" max="' + (thisYear + 1) + '" inputmode="numeric" placeholder="e.g. ' + thisYear + '"')) +
      admField("reg-class", "Current class *", regSelect("reg-class", ["JSS 1", "JSS 2", "JSS 3", "SS 1", "SS 2", "SS 3"], "Select current class", "required")) +
      admField("reg-track", "Science, Arts or Commercial (SS only)",
        '<select id="reg-track"><option value="">Not yet decided</option><option value="Science">Science</option>' +
        '<option value="Arts">Arts</option><option value="Commercial">Commercial</option></select>') +
      admField("reg-session", "Academic session", regSelect("reg-session", admissionSessions(), "Select academic session")) +
      admField("reg-term", "Current term", regSelect("reg-term", ["First Term", "Second Term", "Third Term"], "Select current term")) +
    '</div></fieldset>' +
    '<fieldset class="reg-group"><legend>Parent / guardian</legend><div class="adm-grid">' +
      admField("reg-guardian", "Parent / guardian name *", admInput("reg-guardian", 'required maxlength="120" autocomplete="name"')) +
      admField("reg-guardian-phone", "Parent / guardian phone *", admInput("reg-guardian-phone", 'type="tel" required maxlength="30" inputmode="tel" autocomplete="tel"')) +
      admField("reg-guardian-email", "Parent email", admInput("reg-guardian-email", 'type="email" maxlength="160" autocomplete="email"')) +
      admField("reg-address", "Home address", admInput("reg-address", 'maxlength="500" autocomplete="street-address"')) +
    '</div></fieldset>' +
    '<fieldset class="reg-group"><legend>Portal account</legend><div class="adm-grid">' +
      '<div class="adm-field"><label for="reg-admission">Admission number (if you have one)</label>' +
        admInput("reg-admission", 'maxlength="40" autocomplete="off" aria-describedby="reg-admission-help"') +
        '<small class="adm-help" id="reg-admission-help">If you already have an admission number, enter it. If not, leave blank and the school office will assign one.</small></div>' +
      admField("reg-email", "Email *", admInput("reg-email", 'type="email" required maxlength="160" autocomplete="email"')) +
      admField("reg-pass", "Password *", admInput("reg-pass", 'type="password" required minlength="6" autocomplete="new-password"')) +
      admField("reg-pass2", "Confirm password *", admInput("reg-pass2", 'type="password" required minlength="6" autocomplete="new-password"')) +
    '</div></fieldset>' +
    '<button class="btn reg-submit" type="submit" id="reg-btn" disabled>Submit registration</button>' +
    '<p class="adm-help reg-hint" id="reg-hint">Add your passport photograph to continue.</p>' +
    '</form>');

  var form = document.getElementById("reg-form");
  var msg = document.getElementById("reg-msg");
  var btn = document.getElementById("reg-btn");
  var hint = document.getElementById("reg-hint");
  var photoInput = document.getElementById("reg-photo");
  var photoBlob = null, photoUrl = "";

  function isSenior() { return /^SS /.test(val("reg-class")); }
  function refreshSubmit() {
    var ready = !!photoBlob && form.checkValidity() &&
      document.getElementById("reg-pass").value.length >= 6 &&
      document.getElementById("reg-pass").value === document.getElementById("reg-pass2").value &&
      (!isSenior() || !!val("reg-track"));
    btn.disabled = !ready;
    hint.textContent = !photoBlob ? "Add your passport photograph to continue."
      : (isSenior() && !val("reg-track")) ? "Senior students: choose Science, Arts or Commercial."
      : ready ? "" : "Complete the required fields marked * to continue.";
  }
  document.getElementById("reg-photo-btn").addEventListener("click", function () { photoInput.click(); });
  document.getElementById("reg-photo-preview").addEventListener("click", function () { photoInput.click(); });
  photoInput.addEventListener("change", function () {
    var file = photoInput.files && photoInput.files[0];
    photoBlob = null;
    if (photoUrl) { URL.revokeObjectURL(photoUrl); photoUrl = ""; }
    document.getElementById("reg-photo-preview").innerHTML = '<span id="reg-photo-placeholder">Passport<br>photo</span>';
    refreshSubmit();
    if (!file) return;
    var err = imageFileError(file, "passport photograph");
    if (err) { msg.innerHTML = '<div class="msg err">' + esc(err) + '</div>'; return; }
    /* Silent compression: small square JPEG before anything is sent. */
    compressImage(file, { maxSize: 300, quality: 0.82, targetKB: 80, label: "passport photograph" })
      .then(function (blob) {
        if (photoInput.files[0] !== file) return;
        photoBlob = blob;
        photoUrl = URL.createObjectURL(blob);
        document.getElementById("reg-photo-preview").innerHTML =
          '<img src="' + photoUrl + '" alt="Selected passport photograph preview">';
        msg.innerHTML = "";
        refreshSubmit();
      }, function (e) {
        if (photoInput.files[0] !== file) return;
        msg.innerHTML = '<div class="msg err">' + esc(e.message || "That photograph could not be read. Please choose another photo.") + '</div>';
      });
  });
  form.addEventListener("input", refreshSubmit);
  form.addEventListener("change", refreshSubmit);
  refreshSubmit();

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (!photoBlob) {
      msg.innerHTML = '<div class="msg err">Please add your passport photograph before submitting.</div>';
      window.scrollTo(0, 0); return;
    }
    if (isSenior() && !val("reg-track")) {
      msg.innerHTML = '<div class="msg err">Senior students: please choose Science, Arts or Commercial.</div>';
      document.getElementById("reg-track").focus(); return;
    }
    if (document.getElementById("reg-pass").value !== document.getElementById("reg-pass2").value) {
      msg.innerHTML = '<div class="msg err">Passwords do not match.</div>'; return;
    }
    var details = {
      full_name: val("reg-name"),
      admission_number: val("reg-admission") || null,
      gender: val("reg-gender").toLowerCase(),
      date_of_birth: val("reg-dob") || null,
      admission_year: val("reg-admission-year") ? parseInt(val("reg-admission-year"), 10) : null,
      current_class: val("reg-class"),
      track: val("reg-track") || null,
      academic_session: val("reg-session") || null,
      current_term: val("reg-term") || null,
      guardian_name: val("reg-guardian"),
      guardian_phone: val("reg-guardian-phone"),
      guardian_email: val("reg-guardian-email") || null,
      home_address: val("reg-address") || null
    };
    var meta = { full_name: details.full_name, requested_role: "student",
      admission_number_status: details.admission_number ? "assigned" : "pending" };
    Object.keys(details).forEach(function (k) { if (details[k] != null && k !== "full_name") meta[k] = details[k]; });
    var blob = photoBlob;
    /* Existing students enter their number; it must not already
       belong to another student. Blank is fine: the office assigns
       one later (status pending). Boolean-only check. */
    if (details.admission_number) {
      btn.disabled = true;
      msg.innerHTML = '<div class="msg info">Checking admission number...</div>';
      sb.rpc("admission_number_taken", { p_number: details.admission_number }).then(function (r) {
        if (r.data === true) {
          btn.disabled = false;
          msg.innerHTML = '<div class="msg err">That admission number is already registered to another student. Please check the number, or leave it blank and contact the school office so they can confirm your correct admission number.</div>';
          document.getElementById("reg-admission").focus();
          window.scrollTo(0, 0);
          return;
        }
        if (r.error && !rpcFunctionMissing(r.error)) {
          btn.disabled = false;
          msg.innerHTML = '<div class="msg err">We could not check that admission number just now. Please try again, or leave it blank and the school office will assign one.</div>';
          return;
        }
        createStudentAccount();
      }, function () {
        btn.disabled = false;
        msg.innerHTML = '<div class="msg err">We could not check that admission number just now. Please check your connection and try again, or leave it blank and the school office will assign one.</div>';
      });
    } else {
      createStudentAccount();
    }
    function createStudentAccount() {
    finishSignup("student", meta, val("reg-email"), document.getElementById("reg-pass").value,
      function (uid) {
        /* Passport first, then the details row. If migration 006 has
           not been run yet the details still live in user metadata,
           so the registration is never lost. */
        return uploadAvatarBlob(blob, uid).then(function (url) {
          details.photo_url = url;
        }, function () {}).then(function () {
          var row = { user_id: uid };
          Object.keys(details).forEach(function (k) { row[k] = details[k]; });
          return sb.from("student_details").upsert(row, { onConflict: "user_id" }).then(function () {}, function () {});
        });
      },
      msg, btn,
      "Your details are saved with your account; add your passport photograph in your portal under My Profile after signing in.");
    }
  });
}

function pageRoleRegister(role) {
  var isTeacher = role === "teacher";
  var extra = isTeacher
    ? admField("reg-subject", "Subject you teach", admInput("reg-subject", 'maxlength="80" autocomplete="off"'))
    : admField("reg-phone", "Phone number", admInput("reg-phone", 'type="tel" maxlength="30" inputmode="tel" autocomplete="tel"')) +
      admField("reg-child", "Child admission number (if you know it)", admInput("reg-child", 'maxlength="40" autocomplete="off"'));
  regShell(isTeacher ? "Teacher registration" : "Parent registration",
    isTeacher ? "Create your QRC teacher portal account."
              : "Create your QRC parent portal account to follow your child's progress.",
    '<form id="reg-form" novalidate><div class="adm-grid">' +
      admField("reg-name", "Full name *", admInput("reg-name", 'required maxlength="120" autocomplete="name"'), true) +
      admField("reg-email", "Email *", admInput("reg-email", 'type="email" required maxlength="160" autocomplete="email"'), true) +
      extra +
      '<div class="adm-field adm-full"><label for="reg-avatar">Profile picture (optional)</label>' +
        '<input id="reg-avatar" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif">' +
        '<small class="adm-help">' + (isTeacher
          ? "You can also add it later in your portal under My Profile."
          : "Shown beside your name if you write a parent review. You can also add it later in your portal under My Profile.") +
        '</small></div>' +
      admField("reg-pass", "Password *", admInput("reg-pass", 'type="password" required minlength="6" autocomplete="new-password"')) +
      admField("reg-pass2", "Confirm password *", admInput("reg-pass2", 'type="password" required minlength="6" autocomplete="new-password"')) +
    '</div>' +
    '<button class="btn reg-submit" type="submit" id="reg-btn">Submit registration</button></form>');

  document.getElementById("reg-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var msg = document.getElementById("reg-msg"), btn = document.getElementById("reg-btn");
    if (!e.target.checkValidity()) { e.target.reportValidity(); return; }
    if (document.getElementById("reg-pass").value !== document.getElementById("reg-pass2").value) {
      msg.innerHTML = '<div class="msg err">Passwords do not match.</div>'; return;
    }
    var avatarInput = document.getElementById("reg-avatar");
    var avatarFile = avatarInput && avatarInput.files[0];
    if (avatarFile) {
      var avatarErr = imageFileError(avatarFile, "profile picture");
      if (avatarErr) { msg.innerHTML = '<div class="msg err">' + esc(avatarErr) + '</div>'; return; }
    }
    var meta = { full_name: val("reg-name"), requested_role: role };
    [["subject", "subject"], ["phone", "phone"], ["child", "child_admission_number"]].forEach(function (pair) {
      var el = document.getElementById("reg-" + pair[0]);
      if (el && el.value.trim()) meta[pair[1]] = el.value.trim();
    });
    finishSignup(role, meta, val("reg-email"), document.getElementById("reg-pass").value,
      avatarFile ? function (uid) { return uploadAvatar(avatarFile, uid); } : null,
      msg, btn,
      "You can add your profile picture in your portal under My Profile after signing in.");
  });
}

function pageRegister(preselected) {
  if (!configured) return setupScreen();
  if (state.user) return go("portal");
  if (preselected === "student") return pageStudentRegister();
  if (preselected === "teacher" || preselected === "parent") return pageRoleRegister(preselected);
  /* No role chosen (or admin, which is never self-registered):
     choose at the portal gateway first. */
  go("portal-gateway");
  return pagePortalGateway();
}
function loadSession(){
  if(!configured) return Promise.resolve();
  return sb.auth.getSession().then(function(r){
    state.user=r.data.session?r.data.session.user:null;
    if(!state.user){state.profile=null;state.roles=[];return;}
    return Promise.all([
      sb.from("profiles").select("*").eq("id",state.user.id).maybeSingle(),
      sb.from("user_roles").select("role").eq("user_id",state.user.id)
    ]).then(function(res){
      state.profile=res[0].data||null;
      state.roles=(res[1].data||[]).map(function(x){return x.role;});
      var wanted=state.user.user_metadata&&state.user.user_metadata.requested_role;
      if(!state.roles.length&&["student","teacher","parent"].indexOf(wanted)>=0){
        return sb.from("user_roles").insert({user_id:state.user.id,role:wanted}).then(function(r){
          if(!r.error) state.roles=[wanted];
        });
      }
    });
  });
}

/* ---------- portal ---------- */
var PORTAL_NAV={
  super_admin:[["dashboard","Dashboard"],["admins","Admin Accounts"],["codes","Result Codes"],["students","Students"],["teachers","Teachers"],["classes","Classes and Subjects"],["subject-registration","Subject Registration"],["resources","Learning Resources"],["online-classes","Online Classes"],["payments-admin","Payments"],["scores","Enter Scores"],["results-admin","Results"],["announcements","Announcements"],["events-admin","Events"],["admissions-admin","Admissions"],["reviews-admin","Parent Reviews"],["settings","School Settings"],["audit","Audit Logs"],["profile","My Profile"]],
  admin:[["dashboard","Dashboard"],["students","Students"],["teachers","Teachers"],["classes","Classes and Subjects"],["subject-registration","Subject Registration"],["resources","Learning Resources"],["online-classes","Online Classes"],["payments-admin","Payments"],["scores","Enter Scores"],["attendance","Attendance"],["results-admin","Results"],["announcements","Announcements"],["events-admin","Events"],["admissions-admin","Admissions"],["reviews-admin","Parent Reviews"],["settings","School Settings"],["content","Website Content"],["profile","My Profile"]],
  teacher:[["dashboard","Dashboard"],["my-classes","My Classes"],["subject-registration","Subject Registration"],["resources","Learning Resources"],["online-classes","Online Classes"],["attendance","Attendance"],["scores","Enter Scores"],["timetable","Timetable"],["announcements","Announcements"],["profile","My Profile"]],
  student:[["dashboard","Dashboard"],["my-results","My Results"],["my-attendance","Attendance"],["fees","Fees"],["online-classes","Online Classes"],["resources","Learning Resources"],["subject-registration","Subject Registration"],["timetable","Timetable"],["announcements","Announcements"],["profile","My Profile"]],
  parent:[["dashboard","My Children"],["child-results","Child Results"],["my-attendance","Attendance"],["fees","Fees"],["resources","Learning Resources"],["online-classes","Online Classes"],["announcements","Announcements"],["my-review","Write a Review"],["profile","My Profile"]]
};
function portalChrome(active, body){
  var role=primaryRole();
  var nav=(PORTAL_NAV[role]||[]).map(function(n){
    return '<a href="#/portal/'+n[0]+'" class="'+(active===n[0]?"on":"")+'">'+n[1]+"</a>";
  }).join("");
  app.innerHTML='<div class="portal"><div class="side-overlay" id="side-overlay" aria-hidden="true"></div>'+
  '<aside class="side '+(isSuper()?"super":"")+'" id="side" aria-label="Portal menu">'+
  '<button type="button" class="side-close" id="side-close" aria-label="Close menu">&times;</button>'+
  '<img class="crest" src="'+(window.QRC_LOGO||"")+'" alt="QRC school crest"><p><b>'+esc(SCHOOL.short)+'</b><br><span class="role">'+esc((role||"no role").replace("_"," "))+'</span></p>'+
  '<p style="font-size:.88rem;opacity:.9">'+esc(state.profile?state.profile.full_name:(state.user?state.user.email:""))+'</p>'+
  nav+'<hr style="opacity:.3"><a href="#/">Public Website</a><a href="#" id="logout">Sign Out</a></aside>'+
  '<div class="main"><div class="portal-topbar noprint">'+
  '<button class="btn small burger" id="burger" aria-label="Open menu" aria-controls="side" aria-expanded="false">&#9776; Menu</button>'+
  '<div class="portal-topbar-meta"><b>'+esc(SCHOOL.short)+'</b><span>'+esc((role||"no role").replace("_"," "))+(state.profile?" \u00b7 "+esc(state.profile.full_name):"")+'</span></div></div>'+body+"</div></div>";
  var side=document.getElementById("side"), overlay=document.getElementById("side-overlay"),
      burger=document.getElementById("burger");
  function setSide(open){
    side.classList.toggle("open",open);
    overlay.classList.toggle("show",open);
    burger.setAttribute("aria-expanded",open?"true":"false");
    burger.setAttribute("aria-label",open?"Close menu":"Open menu");
    document.body.classList.toggle("side-open",open);
  }
  burger.addEventListener("click",function(){setSide(!side.classList.contains("open"));});
  document.getElementById("side-close").addEventListener("click",function(){setSide(false);burger.focus();});
  overlay.addEventListener("click",function(){setSide(false);});
  side.addEventListener("click",function(e){
    if(e.target.closest&&e.target.closest("a")) setSide(false);
  });
  side.addEventListener("keydown",function(e){
    if(e.key==="Escape"){setSide(false);burger.focus();}
  });
  document.getElementById("logout").addEventListener("click",function(e){
    e.preventDefault();sb.auth.signOut().then(function(){state.user=null;state.roles=[];state.profile=null;go("");render();});
  });
  window.scrollTo(0,0);
}
function statCards(items){
  return '<div class="grid">'+items.map(function(i){
    return '<div class="card"><div class="stat" id="stat-'+i[1]+'">–</div><div class="sans">'+i[0]+"</div></div>";
  }).join("")+"</div>";
}
function fillCount(table,id,filter){
  var q=sb.from(table).select("id",{count:"exact",head:true});
  if(filter) q=filter(q);
  q.then(function(r){var el=document.getElementById("stat-"+id);if(el)el.textContent=(r.count==null?"–":r.count);});
}

/* Admin / Super Admin: student registrations + admission numbers.
   Pending students get an office-assigned number here (automatic
   QRC/<year>/<sequence>, or a manual number). A student who already
   has a number cannot be given a second one. */
function pageAdminStudents(){
  portalChrome("students",
    '<h2 class="sans">Students</h2><div id="students-msg" aria-live="polite"></div>'+
    '<div class="card" style="margin-bottom:1rem"><h3>Student Registrations</h3>'+
    '<label for="students-search">Search students</label>'+
    '<div class="assignment-search">'+
    '<input id="students-search" type="search" placeholder="Name, email, class, admission number or guardian" autocomplete="off">'+
    '<button type="button" class="btn" id="students-search-btn">Search</button>'+
    '<button type="button" class="btn alt" id="students-search-clear">Clear</button>'+
    '</div>'+
    '<p class="subject-pager-note" id="students-search-count" aria-live="polite">Loading students...</p>'+
    '<div id="student-registrations" style="margin-top:1rem">'+emptyBox("Loading...")+'</div></div>'+
    '<div class="card"><h3>Official Student Records</h3><div id="official-students">'+emptyBox("Loading...")+'</div></div>');

  var registrations=[], official=[], profilesById={}, studentAccountIds={};
  var registrationsLoaded=false, accountsLoaded=false, officialLoaded=false;
  pagerReset("student-registrations"); pagerReset("official-students");
  var box=document.getElementById("student-registrations");
  var msg=document.getElementById("students-msg");
  var searchInput=document.getElementById("students-search");
  var countEl=document.getElementById("students-search-count");

  function statusOf(r){return r.admission_number?"assigned":(r.admission_number_status||"pending");}
  /* Registration rows are enriched with the account profile (name,
     email, phone). Student accounts with no student_details row yet
     (registered before details were saved, or email confirmation was
     pending) are merged in too, so searching a student's name finds
     them instead of showing nothing. */
  function displayRegistrations(){
    var seen={}, rows=registrations.map(function(r){
      seen[r.user_id]=true;
      var profile=profilesById[r.user_id]||{};
      var row={};
      Object.keys(r).forEach(function(k){row[k]=r[k];});
      row.full_name=r.full_name||profile.full_name||"";
      row.email=profile.email||"";
      row.phone=profile.phone||"";
      return row;
    });
    Object.keys(studentAccountIds).forEach(function(uid){
      if(seen[uid]) return;
      var profile=profilesById[uid]||{};
      rows.push({user_id:uid,full_name:profile.full_name||"",email:profile.email||"",
        phone:profile.phone||"",current_class:"",admission_number:null,
        admission_number_status:"pending",guardian_name:"",guardian_phone:"",
        guardian_email:"",_incomplete:true});
    });
    return rows;
  }
  function renderRegistrations(){
    if(!box||!searchInput) return;
    var q=searchInput.value||"";
    var all=displayRegistrations();
    var rows=all.filter(function(r){
      return searchMatch(q,[r.full_name,r.email,r.phone,r.current_class,
        r.admission_number,r.guardian_name,r.guardian_phone,r.guardian_email,
        r.track,r.academic_session,r.current_term,statusOf(r),
        r._incomplete?"registration incomplete":""]);
    });
    if(countEl){
      countEl.textContent=(!registrationsLoaded&&!accountsLoaded)
        ? "Loading students..."
        : (q.trim()
          ? rows.length+" student"+(rows.length===1?"":"s")+" found."
          : all.length+" student"+(all.length===1?"":"s")+".");
    }
    if(!registrationsLoaded&&!accountsLoaded){
      box.innerHTML=emptyBox("Loading..."); return;
    }
    if(!all.length){box.innerHTML=emptyBox("No student registrations yet.");return;}
    if(!rows.length){
      box.innerHTML=emptyBox('No students match "'+q.trim()+'". Check the name, email, class, admission number or guardian, or tap Clear to see every student.');
      return;
    }
    box.innerHTML='<div class="tablewrap"><table><thead><tr><th>Student</th><th>Class</th><th>Admission number</th><th>Guardian</th><th>Assign number</th></tr></thead><tbody>'+
      pagerSlice("student-registrations",rows).map(function(r){
        var pending=!r.admission_number;
        return '<tr><td><b>'+esc(r.full_name||"")+'</b>'+
          (r.email?'<br>'+esc(r.email):"")+'</td><td>'+esc(r.current_class||"—")+'</td>'+
          '<td>'+(pending?'<span class="tag rose">Pending</span>':'<b>'+esc(r.admission_number)+'</b>')+'</td>'+
          '<td>'+esc(r.guardian_name||"")+(r.guardian_phone?'<br>'+esc(r.guardian_phone):"")+
          (r.guardian_email?'<br>'+esc(r.guardian_email):"")+'</td>'+
          '<td>'+(r._incomplete
            ? '<span class="sans">Registration details incomplete</span>'
            : pending
            ? '<span class="assign-row"><input id="assign-'+esc(r.user_id)+'" maxlength="40" placeholder="Manual number (optional)" aria-label="Manual admission number for '+esc(r.full_name||"student")+'">'+
              '<button type="button" class="btn small" data-assign="'+esc(r.user_id)+'">Assign</button></span>'
            : '<span class="sans">Assigned</span>')+'</td></tr>';
      }).join("")+'</tbody></table></div>'+pagerHtml("student-registrations",rows.length);
    pagerBind(box,"student-registrations",renderRegistrations);
  }
  function renderOfficial(){
    var el=document.getElementById("official-students"); if(!el) return;
    var q=searchInput?searchInput.value||"":"";
    var rows=official.filter(function(row){
      return searchMatch(q,[row.admission_number,row.full_name,row.gender,
        row.date_of_birth,row.status]);
    });
    if(!officialLoaded){el.innerHTML=emptyBox("Loading...");return;}
    if(!official.length){el.innerHTML=emptyBox("No official student records yet.");return;}
    if(!rows.length){
      el.innerHTML=emptyBox('No official student records match "'+q.trim()+'".');
      return;
    }
    el.innerHTML='<p class="subject-pager-note">'+rows.length+" official record"+
      (rows.length===1?"":"s")+(q.trim()?" found.":".")+'</p>'+
      '<div class="tablewrap"><table><thead><tr><th>Admission number</th><th>Student</th><th>Gender</th><th>Date of birth</th><th>Status</th></tr></thead><tbody>'+
      pagerSlice("official-students",rows).map(function(row){
        return '<tr><td><b>'+esc(row.admission_number)+'</b></td><td>'+esc(row.full_name)+'</td><td>'+esc(row.gender||"")+'</td><td>'+esc(row.date_of_birth||"")+'</td><td>'+esc(row.status||"")+'</td></tr>';
      }).join("")+'</tbody></table></div>'+pagerHtml("official-students",rows.length);
    pagerBind(el,"official-students",renderOfficial);
  }
  function applyStudentSearch(){
    pagerReset("student-registrations"); pagerReset("official-students");
    renderRegistrations(); renderOfficial();
  }
  /* Live search as the admin types, plus Search / Clear buttons and
     Enter, so the result is visible whichever way they use it. The
     listeners are bound once, right after the page is drawn, and
     re-render from the already-loaded data (including a query typed
     while the data was still loading). */
  searchInput.addEventListener("input",applyStudentSearch);
  searchInput.addEventListener("search",applyStudentSearch);
  searchInput.addEventListener("keydown",function(e){
    if(e.key==="Enter"){e.preventDefault();applyStudentSearch();}
  });
  document.getElementById("students-search-btn").addEventListener("click",applyStudentSearch);
  document.getElementById("students-search-clear").addEventListener("click",function(){
    searchInput.value=""; applyStudentSearch(); searchInput.focus();
  });
  box.addEventListener("click",function(e){
    var btn=e.target.closest?e.target.closest("[data-assign]"):null;
    if(!btn) return;
    var uid=btn.getAttribute("data-assign");
    var input=document.getElementById("assign-"+uid);
    var manual=input?input.value.trim():"";
    btn.disabled=true; btn.textContent="Assigning...";
    sb.rpc("assign_admission_number",{p_student_user_id:uid,p_number:manual||null}).then(function(r){
      if(r.error){
        btn.disabled=false; btn.textContent="Assign";
        msg.innerHTML='<div class="msg err">'+esc(rpcFunctionMissing(r.error)
          ? "Admission number assignment is not switched on yet. Run migration 007 in Supabase, then try again."
          : (r.error.message||"Could not assign the admission number."))+'</div>';
        return;
      }
      registrations.forEach(function(row){
        if(row.user_id===uid){row.admission_number=r.data;row.admission_number_status="assigned";}
      });
      msg.innerHTML='<div class="msg ok">Admission number <b>'+esc(r.data)+'</b> assigned. The student will see it on their dashboard.</div>';
      renderRegistrations();
    },function(){
      btn.disabled=false; btn.textContent="Assign";
      msg.innerHTML='<div class="msg err">Could not assign the admission number. Check your connection and try again.</div>';
    });
  });

  function loadRegistrations(withStatus){
    var cols="user_id,full_name,current_class,admission_number,guardian_name,guardian_phone,guardian_email,track,academic_session,current_term,created_at"+
      (withStatus?",admission_number_status":"");
    return sb.from("student_details").select(cols)
      .order("created_at",{ascending:false}).limit(1000).then(function(r){
        if(r.error&&withStatus) return loadRegistrations(false);
        registrationsLoaded=true;
        if(r.error){
          if(!accountsLoaded) box.innerHTML=emptyBox("Student registrations could not be loaded.");
          renderRegistrations(); return;
        }
        registrations=r.data||[];
        renderRegistrations();
      },function(){
        registrationsLoaded=true; renderRegistrations();
      });
  }
  loadRegistrations(true);
  /* Account profiles + student roles, so search also matches the
     student's own email/phone and finds student accounts that have
     no registration-details row yet. Admins can read profiles and
     roles for everyone (migration 001 RLS). */
  Promise.all([
    sb.from("profiles").select("id,full_name,email,phone").limit(1000),
    sb.from("user_roles").select("user_id").eq("role","student").limit(1000)
  ]).then(function(results){
    (results[0].data||[]).forEach(function(profile){
      profilesById[profile.id]=profile;
    });
    (results[1].data||[]).forEach(function(row){
      studentAccountIds[row.user_id]=true;
    });
    accountsLoaded=true;
    renderRegistrations();
  },function(){
    accountsLoaded=true; renderRegistrations();
  });

  sb.from("students").select("admission_number,full_name,gender,date_of_birth,status")
    .order("full_name").limit(1000).then(function(r){
      officialLoaded=true;
      official=r.error?[]:(r.data||[]);
      renderOfficial();
    },function(){officialLoaded=true;official=[];renderOfficial();});
}

/* ---------- dashboard features (migration 008) ----------
   My Results, Attendance, Fees/Payments, Learning Resources,
   Online Classes + Assignments, shared Subject Registration.
   Student and teacher write subject registrations to the same
   student_subjects table, so whoever registers first, the other
   sees it already done. Bank details come from school_settings
   (admin-editable) and reflect on every dashboard. */
var DASH_SUBJECTS=["English Language","Mathematics","Civic Education","Basic Science","Basic Technology","Social Studies","Christian Religious Studies","Home Economics","Agricultural Science","Computer Studies","Business Studies","French","Igbo Language","Physical and Health Education","Cultural and Creative Arts","Biology","Chemistry","Physics","Further Mathematics","Literature in English","Government","Economics","Geography","History","Financial Accounting","Commerce","Marketing","Technical Drawing","Food and Nutrition","Data Processing"];
var DASH_CLASSES=["JSS 1","JSS 2","JSS 3","SS 1","SS 2","SS 3"];
/* Active subjects from the Classes and Subjects module. Null until
   loaded (or when the table is empty / migration 018 not run), in
   which case the built-in DASH_SUBJECTS list is used. */
var DB_SUBJECT_NAMES=null;
function subjectNames(){
  return (DB_SUBJECT_NAMES&&DB_SUBJECT_NAMES.length)?DB_SUBJECT_NAMES:DASH_SUBJECTS;
}
function loadSubjectNames(){
  return sb.from("subjects").select("name,is_active").order("name").limit(1000)
    .then(function(r){
      if(!r.error){
        var names=(r.data||[]).filter(function(x){return x.is_active!==false;})
          .map(function(x){return x.name;});
        DB_SUBJECT_NAMES=names.length?names:null;
      }
      return subjectNames();
    },function(){return subjectNames();});
}
var DASH_TERMS=["First Term","Second Term","Third Term"];
function money(n){return "\u20A6"+Number(n||0).toLocaleString("en-NG",{maximumFractionDigits:2});}
function dashSettings(){
  return sb.from("school_settings").select("*").eq("id",1).maybeSingle()
    .then(function(r){return r.data||{};},function(){return {};});
}
function sessionOptions(sel){
  return admissionSessions().map(function(s){
    return '<option'+(s===sel?" selected":"")+'>'+esc(s)+"</option>";}).join("");
}
function termOptions(sel){
  return DASH_TERMS.map(function(t){
    return '<option'+(t===sel?" selected":"")+'>'+esc(t)+"</option>";}).join("");
}
function classOptions(sel,allLabel){
  return (allLabel?'<option value="">'+esc(allLabel)+"</option>":"")+
    DASH_CLASSES.map(function(c){
      return '<option'+(c===sel?" selected":"")+'>'+esc(c)+"</option>";}).join("");
}
function subjectOptions(sel){
  return '<option value="">Select subject</option>'+subjectNames().map(function(s){
    return '<option'+(s===sel?" selected":"")+'>'+esc(s)+"</option>";}).join("");
}
function dashMsg(id,text,ok){
  var el=document.getElementById(id);
  if(el) el.innerHTML='<div class="msg '+(ok?"ok":"err")+'">'+esc(text)+"</div>";
}
function setupMissing(error){
  return error&&/relation|does not exist|schema cache|Could not find/i.test(error.message||"");
}
function setupNote(){
  return emptyBox("This section is being set up. Please try again after the school runs the latest update (migration 008).");
}
/* Documents upload as-is (max 10MB). Receipt/assignment images are
   silently resized/compressed first, without cropping the page. */
function compressImageFit(file,maxDim,targetKB){
  return decodeImageFile(file).then(function(source){
    var sw=source.naturalWidth||source.width, sh=source.naturalHeight||source.height;
    var scale=Math.min(1,maxDim/Math.max(sw,sh));
    var w=Math.max(1,Math.round(sw*scale)), h=Math.max(1,Math.round(sh*scale));
    var canvas=document.createElement("canvas"); canvas.width=w; canvas.height=h;
    var ctx=canvas.getContext("2d");
    ctx.fillStyle="#fff"; ctx.fillRect(0,0,w,h);
    ctx.imageSmoothingEnabled=true; ctx.imageSmoothingQuality="high";
    ctx.drawImage(source,0,0,w,h);
    if(source.close) source.close();
    var qualities=[0.82,0.72,0.62,0.52,0.42], best=null;
    function tryQ(i){
      return canvasToJpeg(canvas,qualities[i]).then(function(blob){
        if(!best||blob.size<best.size) best=blob;
        if(blob.size<=targetKB*1024||i>=qualities.length-1) return best;
        return tryQ(i+1);
      });
    }
    return tryQ(0);
  });
}
function uploadPrivateFile(file,prefix){
  if(!file) return Promise.resolve(null);
  if(file.size>10*1024*1024) return Promise.reject(new Error("File is too large. Please choose a file under 10MB."));
  var isImage=/^image\//.test(file.type||"")&&!/svg/.test(file.type||"");
  var prep=isImage
    ? compressImageFit(file,1400,350).then(function(blob){
        return {blob:blob,ext:"jpg",type:"image/jpeg"};})
    : Promise.resolve({blob:file,
        ext:(String(file.name||"file").split(".").pop()||"bin").toLowerCase().replace(/[^a-z0-9]/g,"")||"bin",
        type:file.type||"application/octet-stream"});
  return prep.then(function(p){
    var path=prefix+"/"+Date.now()+"-"+Math.random().toString(36).slice(2,9)+"."+p.ext;
    return sb.storage.from("student-documents").upload(path,p.blob,{contentType:p.type,upsert:false})
      .then(function(r){if(r.error) throw r.error; return path;});
  });
}
function openPrivateFile(path){
  if(!path) return;
  sb.storage.from("student-documents").createSignedUrl(path,600).then(function(r){
    if(r.data&&r.data.signedUrl) window.open(r.data.signedUrl,"_blank","noopener");
    else alert("Could not open that file. Please try again.");
  });
}
function ownStudentDetails(){
  return sb.from("student_details").select("*").eq("user_id",state.user.id).maybeSingle()
    .then(function(r){return r.data||null;},function(){return null;});
}

/* ----- branded result sheet (check page + dashboard download) ----- */
function gradeFor(total){
  total=Number(total);
  if(isNaN(total)) return "";
  if(total>=70) return "A"; if(total>=60) return "B"; if(total>=50) return "C";
  if(total>=45) return "D"; if(total>=40) return "E"; return "F";
}
function remarkFor(total){
  total=Number(total);
  if(isNaN(total)) return "";
  if(total>=70) return "Excellent"; if(total>=60) return "Very Good";
  if(total>=50) return "Good"; if(total>=45) return "Pass";
  if(total>=40) return "Fair"; return "Failed";
}
function ordinal(n){
  n=Number(n); if(!n||isNaN(n)) return "";
  var v=n%100;
  if(v>=11&&v<=13) return n+"th";
  return n+({1:"st",2:"nd",3:"rd"}[n%10]||"th");
}
function positionLabel(pos,cohort){
  if(!pos) return "\u2014";
  return ordinal(pos)+(cohort?" of "+cohort:"");
}
function autoTeacherComment(average){
  average=Number(average);
  if(isNaN(average)) return "";
  if(average>=70) return "Excellent performance. Keep it up.";
  if(average>=60) return "Very good performance. Keep it up.";
  if(average>=50) return "Good performance. Keep improving.";
  if(average>=45) return "Fair performance. Needs improvement.";
  if(average>=40) return "Poor performance. Needs improvement.";
  return "Poor performance. Needs serious improvement.";
}
function brandedResultHtml(d){
  var subjects=d.subjects||[];
  var totals=subjects.map(function(s){return Number(s.total);}).filter(function(n){return !isNaN(n);});
  var sum=totals.reduce(function(a,b){return a+b;},0);
  var avg=totals.length?(sum/totals.length):0;
  var scheme=d.mark_scheme||{};
  var first=subjects[0]||{};
  var hasAssignment=subjects.some(function(s){return s.assignment!=null||s.assignment_max!=null;});
  var caMax=scheme.ca_max!=null?scheme.ca_max:(first.ca_max!=null?first.ca_max:(hasAssignment?20:30));
  var asMax=scheme.assignment_max!=null?scheme.assignment_max:(first.assignment_max!=null?first.assignment_max:(hasAssignment?20:null));
  var exMax=scheme.exam_max!=null?scheme.exam_max:(first.exam_max!=null?first.exam_max:(hasAssignment?60:70));
  var rows=subjects.map(function(s){
    return "<tr><td>"+esc(s.subject)+"</td><td>"+esc(s.ca==null?"":s.ca)+"</td><td>"+
      esc(s.assignment==null?"\u2014":s.assignment)+"</td><td>"+
      esc(s.exam==null?"":s.exam)+"</td><td><b>"+esc(s.total==null?"":s.total)+"</b></td><td>"+
      esc(s.grade||gradeFor(s.total))+"</td><td>"+
      esc(positionLabel(s.subject_position,s.subject_cohort))+"</td><td>"+
      esc((s.remark&&String(s.remark).trim())?s.remark:remarkFor(s.total))+"</td></tr>";
  }).join("");
  var overallPos=d.overall_position
    ? positionLabel(d.overall_position,d.class_size)
    : (d.position||"\u2014");
  var teacherComment=
    (d.teacher_comment&&String(d.teacher_comment).trim())
      ? String(d.teacher_comment).trim()
      : (d.overall_remark&&String(d.overall_remark).trim())
        ? String(d.overall_remark).trim()
        : (totals.length?autoTeacherComment(avg):"");
  return '<div class="result-sheet">'+
  '<div class="result-sheet-head"><img class="result-crest" src="'+(window.QRC_LOGO||"")+'" alt="QRC school crest">'+
  '<div><div class="result-school">'+esc(SCHOOL.name)+'</div>'+
  '<div class="result-sub">Eziowelle, Idemili North, Anambra State &middot; '+esc(SCHOOL.motto)+'</div>'+
  '<div class="result-title">Student Result Sheet</div></div></div>'+
  '<div class="result-meta sans">'+
  '<span><b>Student:</b> '+esc(d.student_name||"")+'</span>'+
  '<span><b>Admission No:</b> '+esc(d.admission_number||"")+'</span>'+
  '<span><b>Class:</b> '+esc(d.class_name||"")+'</span>'+
  '<span><b>Session:</b> '+esc(d.session_name||"")+'</span>'+
  '<span><b>Term:</b> '+esc(d.term_name||"")+'</span></div>'+
  '<div class="result-table-wrap"><img class="result-watermark" src="'+(window.QRC_LOGO||"")+'" alt="" aria-hidden="true">'+
  '<div class="tablewrap"><table><thead><tr><th>Subject</th><th>CA ('+esc(caMax)+')</th><th>Assignment ('+esc(asMax==null?"\u2014":asMax)+')</th><th>Exam ('+esc(exMax)+')</th><th>Total (100)</th><th>Grade</th><th>Position</th><th>Remark</th></tr></thead><tbody>'+
  (rows||'<tr><td colspan="8">No subjects recorded.</td></tr>')+"</tbody></table></div></div>"+
  '<div class="result-summary sans"><span><b>Subjects:</b> '+esc(subjects.length)+'</span>'+
  '<span><b>Total:</b> '+esc(sum)+'</span>'+
  '<span><b>Average:</b> '+esc(avg?avg.toFixed(1):"")+'</span>'+
  '<span><b>Overall Position:</b> '+esc(overallPos)+'</span></div>'+
  (teacherComment
    ? '<div class="teacher-comment-card">'+
      '<div class="teacher-comment-label">Teacher\u2019s comment</div>'+
      '<div class="teacher-comment-text">'+esc(teacherComment)+"</div></div>"
    : "")+
  '<p class="result-scale sans"><b>Grading scale:</b> A 70\u2013100 &middot; B 60\u201369 &middot; C 50\u201359 &middot; D 45\u201349 &middot; E 40\u201344 &middot; F 0\u201339</p>'+
  "</div>";
}
function printResultSheet(d){
  var old=document.getElementById("print-sheet");
  if(old) old.remove();
  var div=document.createElement("div");
  div.id="print-sheet";
  div.innerHTML=brandedResultHtml(d);
  document.body.appendChild(div);
  document.body.classList.add("printing-result");
  function cleanup(){
    document.body.classList.remove("printing-result");
    var el=document.getElementById("print-sheet"); if(el) el.remove();
    window.removeEventListener("afterprint",cleanup);
  }
  window.addEventListener("afterprint",cleanup);
  setTimeout(function(){window.print(); setTimeout(cleanup,800);},60);
}

/* ----- My Results ----- */
function pageMyResults(section){
  portalChrome(section,
    '<h2 class="sans">'+(section==="child-results"?"Child Results":"My Results")+'</h2>'+
    '<div class="card" style="margin-bottom:1rem"><p class="sans" style="margin:0">Results you check with a PIN while signed in as the student are saved here, so you can download the school result sheet again any time.</p>'+
    '<p style="margin:.8rem 0 0"><a class="btn" href="#/results">Check Result with PIN</a></p></div>'+
    '<div class="dash-filters"><label>Session<select id="res-session"><option value="">All sessions</option>'+sessionOptions("")+'</select></label>'+
    '<label>Term<select id="res-term"><option value="">All terms</option>'+termOptions("")+'</select></label></div>'+
    '<div id="my-results-list">'+emptyBox("Loading...")+"</div>");
  var rows=[];
  pagerReset("my-results");
  function renderList(){
    var box=document.getElementById("my-results-list"); if(!box) return;
    var sess=val("res-session"), term=val("res-term");
    var shown=rows.filter(function(r){
      return (!sess||r.session_name===sess)&&(!term||r.term_name===term);});
    if(!rows.length){
      box.innerHTML=emptyBox("No saved results yet. Check your result with your PIN and it will appear here for download.");
      return;
    }
    if(!shown.length){box.innerHTML=emptyBox("No saved result for that session and term.");return;}
    box.innerHTML=pagerSlice("my-results",shown).map(function(r){
      var i=rows.indexOf(r);
      var snap=r.result_snapshot||{};
      var subs=snap.subjects||[];
      var avg=subs.length?subs.reduce(function(a,x){return a+(Number(x.total)||0);},0)/subs.length:0;
      return '<div class="card" style="margin-bottom:1rem"><p class="sans"><b>'+
        esc(r.session_name)+" &middot; "+esc(r.term_name)+'</b> <span class="tag">Checked '+
        esc((r.accessed_at||"").slice(0,10))+'</span></p>'+
        '<p class="sans">'+esc(subs.length)+' subject(s)'+
        (avg?' &middot; Average '+esc(avg.toFixed(1)):"")+
        (snap.overall_position?' &middot; Overall Position '+
          esc(positionLabel(snap.overall_position,snap.class_size)):"")+'</p>'+
        '<p class="noprint"><button type="button" class="btn" data-open-result="'+i+'">View / Download Result Sheet</button></p></div>';
    }).join("")+pagerHtml("my-results",shown.length);
    pagerBind(box,"my-results",renderList);
    Array.prototype.forEach.call(box.querySelectorAll("[data-open-result]"),function(b){
      b.addEventListener("click",function(){
        openResultSheet(
          rows[Number(b.getAttribute("data-open-result"))].result_snapshot||{},
          "#/portal/"+section,"Back to My Results",false);
      });
    });
  }
  document.getElementById("res-session").addEventListener("change",function(){pagerReset("my-results");renderList();});
  document.getElementById("res-term").addEventListener("change",function(){pagerReset("my-results");renderList();});
  sb.from("student_result_access").select("*").eq("user_id",state.user.id)
    .order("accessed_at",{ascending:false}).then(function(r){
      if(r.error){
        document.getElementById("my-results-list").innerHTML=
          setupMissing(r.error)?setupNote():emptyBox("Your saved results could not be loaded.");
        return;
      }
      rows=r.data||[]; renderList();
    });
}

/* ----- Attendance summary ----- */
function pageMyAttendance(section){
  portalChrome(section,'<h2 class="sans">Attendance</h2><div id="att-box">'+emptyBox("Loading...")+"</div>");
  pagerReset("attendance-records");
  function show(records,name){
    var box=document.getElementById("att-box"); if(!box) return;
    if(!records||!records.length){
      box.innerHTML=emptyBox("No attendance records yet. Attendance taken by teachers will show here.");
      return;
    }
    var counts={present:0,absent:0,late:0,excused:0};
    records.forEach(function(r){if(counts[r.status]!=null) counts[r.status]++;});
    var pct=Math.round(((counts.present+counts.late)/records.length)*100);
    box.innerHTML=(name?'<p class="sans"><b>'+esc(name)+"</b></p>":"")+
      statCards([["Days present","att-p"],["Days absent","att-a"],["Late","att-l"],["Attendance","att-pct"]])+
      '<div class="tablewrap"><table><thead><tr><th>Date</th><th>Status</th><th>Note</th></tr></thead><tbody>'+
      pagerSlice("attendance-records",records).map(function(r){
        return "<tr><td>"+esc(r.on_date)+"</td><td>"+esc(r.status)+"</td><td>"+esc(r.note||"")+"</td></tr>";
      }).join("")+"</tbody></table></div>"+pagerHtml("attendance-records",records.length);
    pagerBind(box,"attendance-records",function(){show(records,name);});
    document.getElementById("stat-att-p").textContent=counts.present;
    document.getElementById("stat-att-a").textContent=counts.absent;
    document.getElementById("stat-att-l").textContent=counts.late;
    document.getElementById("stat-att-pct").textContent=pct+"%";
  }
  function loadForStudent(student){
    if(!student){
      document.getElementById("att-box").innerHTML=
        emptyBox("Your account is not linked to an official student record yet. Please contact the school office so your attendance can show here.");
      return;
    }
    sb.from("attendance_records").select("*").eq("student_id",student.id)
      .order("on_date",{ascending:false}).limit(200).then(function(r){
        show(r.data||[],student.full_name);
      });
  }
  if(hasRole("parent")&&!hasRole("student")){
    sb.from("student_guardians").select("student_id,verified").eq("guardian_id",state.user.id)
      .eq("verified",true).limit(1).then(function(r){
        if(!r.data||!r.data.length){loadForStudent(null);return;}
        sb.from("students").select("id,full_name").eq("id",r.data[0].student_id).maybeSingle()
          .then(function(r2){loadForStudent(r2.data);});
      });
    return;
  }
  sb.from("students").select("id,full_name,admission_number").eq("user_id",state.user.id)
    .maybeSingle().then(function(r){
      if(r.data){loadForStudent(r.data);return;}
      ownStudentDetails().then(function(sd){
        if(!sd||!sd.admission_number){loadForStudent(null);return;}
        sb.from("students").select("id,full_name,admission_number")
          .eq("admission_number",sd.admission_number).maybeSingle()
          .then(function(r2){loadForStudent(r2.data);});
      });
    });
}

/* ----- Fees and payments ----- */
function bankDetailsHtml(settings){
  var bankIcon='<svg class="bank-transfer-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21h18"/><path d="M5 18h14"/><path d="M6 18v-7"/><path d="M10 18v-7"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="m12 3 9 5H3l9-5Z"/></svg>';
  var copyIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
  return '<div class="bank-transfer-card">'+
  '<div class="bank-transfer-head">'+bankIcon+'<h3>Transfer to the school account</h3></div>'+
  '<div class="bank-transfer-rows">'+
  '<div class="bank-transfer-row"><span class="bank-transfer-label">Bank</span>'+
  '<span class="bank-transfer-value">'+esc(settings.bank_name||"To be confirmed by the school office")+'</span></div>'+
  '<div class="bank-transfer-row"><span class="bank-transfer-label">Account number</span>'+
  '<span class="bank-transfer-value bank-transfer-number-wrap"><span class="bank-transfer-number" id="bank-acct">'+
  esc(settings.bank_account_number||"To be confirmed")+'</span>'+
  (settings.bank_account_number
    ? '<button type="button" class="bank-copy-btn" id="copy-acct" aria-label="Copy account number" title="Copy account number">'+copyIcon+'</button>'
    : "")+
  '</span></div>'+
  '<div class="bank-transfer-row"><span class="bank-transfer-label">Account name</span>'+
  '<span class="bank-transfer-value">'+esc(settings.bank_account_name||SCHOOL.name)+'</span></div>'+
  '</div>'+
  '<p class="bank-transfer-note">After transfer, submit your receipt below so the office can approve it.</p></div>';
}
function setupCopyAccount(){
  var b=document.getElementById("copy-acct");
  if(!b) return;
  var original=b.innerHTML, timer=null;
  b.addEventListener("click",function(){
    var num=document.getElementById("bank-acct").textContent.trim();
    function done(){
      b.classList.add("copied");
      b.setAttribute("aria-label","Account number copied");
      b.title="Copied";
      b.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
      clearTimeout(timer);
      timer=setTimeout(function(){
        b.classList.remove("copied");
        b.setAttribute("aria-label","Copy account number");
        b.title="Copy account number";
        b.innerHTML=original;
      },2000);
    }
    if(navigator.clipboard&&navigator.clipboard.writeText)
      navigator.clipboard.writeText(num).then(done,function(){});
    else{
      var ta=document.createElement("textarea"); ta.value=num;
      document.body.appendChild(ta); ta.select();
      try{document.execCommand("copy"); done();}catch(e){}
      ta.remove();
    }
  });
}
function pageFees(){
  portalChrome("fees",'<h2 class="sans">Fees &amp; Payments</h2><div id="fees-msg"></div><div id="fees-box">'+emptyBox("Loading...")+"</div>");
  Promise.all([dashSettings(),ownStudentDetails()]).then(function(res){
    var settings=res[0], sd=res[1];
    var myClass=sd?sd.current_class:null;
    var sess=settings.current_session||admissionSessions()[0];
    var term=settings.current_term||"First Term";
    var box=document.getElementById("fees-box"); if(!box) return;
    box.innerHTML=bankDetailsHtml(settings)+
    '<div class="dash-filters"><label>Session<select id="fee-session">'+sessionOptions(sess)+'</select></label>'+
    '<label>Term<select id="fee-term">'+termOptions(term)+'</select></label></div>'+
    '<div id="fee-summary">'+emptyBox("Loading fees...")+'</div>'+
    '<div class="card" style="margin:1rem 0"><h3>Pay Online</h3>'+
    '<label for="online-fee">What do you want to pay?</label><select id="online-fee"></select>'+
    '<p><button type="button" class="btn" id="pay-online">Pay Online</button></p>'+
    '<p class="sans">'+(settings.paystack_public_key
      ? "You will pay securely with Paystack. The office confirms your payment before it shows as paid."
      : "Online payment will be enabled by the school soon. Please pay by bank transfer for now.")+'</p></div>'+
    '<div class="card" style="margin-bottom:1rem"><h3>Submit Transfer Receipt</h3>'+
    '<form id="receipt-form"><div class="dash-grid">'+
    '<label>Category<select id="rc-category"></select></label>'+
    '<label>Amount (\u20A6)<input id="rc-amount" type="number" min="1" step="any" required></label>'+
    '<label>Date paid<input id="rc-date" type="date" required></label>'+
    '<label>Transfer reference (optional)<input id="rc-ref" placeholder="Leave blank if you do not have one" maxlength="80"></label>'+
    '<label>Receipt photo or file<input id="rc-file" type="file" accept="image/*,.pdf"></label>'+
    '<label>Note (optional)<input id="rc-note" maxlength="200" placeholder="Student name if paying for a child"></label>'+
    '</div><p><button class="btn" type="submit" id="rc-btn">Submit Receipt</button></p></form></div>'+
    '<h3 class="sans">Payment History</h3><div id="fee-history">'+emptyBox("Loading...")+"</div>";
    setupCopyAccount();
    var feeItems=[], payments=[];
    pagerReset("fee-items"); pagerReset("fee-history");
    function currentFees(){
      var s=val("fee-session"), t=val("fee-term");
      return feeItems.filter(function(f){
        return f.session_name===s&&f.term_name===t&&(!f.class_name||!myClass||f.class_name===myClass);});
    }
    function renderFees(){
      var s=val("fee-session"), t=val("fee-term");
      var fees=currentFees();
      var due=fees.reduce(function(a,f){return a+Number(f.amount||0);},0);
      var mine=payments.filter(function(p){return p.session_name===s&&p.term_name===t;});
      var paid=mine.filter(function(p){return p.status==="approved"||p.status==="paid";})
        .reduce(function(a,p){return a+Number(p.amount||0);},0);
      var opts=fees.map(function(f){
        return '<option value="'+esc(f.id)+'" data-amount="'+esc(f.amount)+'" data-name="'+esc(f.name)+'">'+
          esc(f.name)+" \u2014 "+money(f.amount)+"</option>";}).join("");
      var prevOnline=document.getElementById("online-fee").value;
      var prevCategory=document.getElementById("rc-category").value;
      document.getElementById("online-fee").innerHTML=opts||'<option value="">No fees set for this term yet</option>';
      if(prevOnline) document.getElementById("online-fee").value=prevOnline;
      document.getElementById("rc-category").innerHTML=
        (fees.map(function(f){return '<option>'+esc(f.name)+"</option>";}).join("")+
        '<option>School Fees</option><option>Other Payment</option>');
      if(prevCategory) document.getElementById("rc-category").value=prevCategory;
      document.getElementById("fee-summary").innerHTML=
        (fees.length
          ? '<div class="tablewrap"><table><thead><tr><th>Fee</th><th>Class</th><th>Amount</th></tr></thead><tbody>'+
            pagerSlice("fee-items",fees).map(function(f){return "<tr><td>"+esc(f.name)+"</td><td>"+esc(f.class_name||"All classes")+"</td><td>"+money(f.amount)+"</td></tr>";}).join("")+
            "</tbody></table></div>"+pagerHtml("fee-items",fees.length)
          : emptyBox("No fees have been set for "+s+" "+t+" yet. The school office will publish them here."))+
        statCards([["Total due","fee-due"],["Paid / approved","fee-paid"],["Balance","fee-bal"]]);
      document.getElementById("stat-fee-due").textContent=money(due);
      document.getElementById("stat-fee-paid").textContent=money(paid);
      document.getElementById("stat-fee-bal").textContent=money(Math.max(0,due-paid));
      var hist=document.getElementById("fee-history");
      hist.innerHTML=payments.length
        ? '<div class="tablewrap"><table><thead><tr><th>Date</th><th>Category</th><th>Amount</th><th>Method</th><th>Reference</th><th>Status</th><th>Receipt</th></tr></thead><tbody>'+
          pagerSlice("fee-history",payments).map(function(p){
            return "<tr><td>"+esc(p.paid_on||(p.created_at||"").slice(0,10))+"</td><td>"+esc(p.category)+
            "</td><td>"+money(p.amount)+"</td><td>"+esc(p.method)+"</td><td>"+esc(p.reference||"")+
            '</td><td><span class="tag'+(p.status==="approved"||p.status==="paid"?"":' rose')+'">'+esc(p.status)+"</span></td>"+
            "<td>"+(p.receipt_path?'<button type="button" class="btn small alt" data-receipt="'+esc(p.receipt_path)+'">View</button>':"")+"</td></tr>";
          }).join("")+"</tbody></table></div>"+pagerHtml("fee-history",payments.length)
        : emptyBox("No payments submitted yet.");
      pagerBind(document.getElementById("fee-summary"),"fee-items",renderFees);
      pagerBind(hist,"fee-history",renderFees);
      Array.prototype.forEach.call(hist.querySelectorAll("[data-receipt]"),function(b){
        b.addEventListener("click",function(){openPrivateFile(b.getAttribute("data-receipt"));});
      });
    }
    function loadAll(){
      return Promise.all([
        sb.from("fee_items").select("*").eq("is_active",true).order("created_at"),
        sb.from("fee_payments").select("*")
          .or("student_user_id.eq."+state.user.id+",payer_id.eq."+state.user.id)
          .order("created_at",{ascending:false}).limit(1000)
      ]).then(function(r){
        if(r[0].error&&setupMissing(r[0].error)){
          document.getElementById("fee-summary").innerHTML=setupNote(); return;
        }
        feeItems=r[0].data||[]; payments=r[1].data||[]; renderFees();
      });
    }
    document.getElementById("fee-session").addEventListener("change",function(){pagerReset("fee-items");pagerReset("fee-history");renderFees();});
    document.getElementById("fee-term").addEventListener("change",function(){pagerReset("fee-items");pagerReset("fee-history");renderFees();});
    document.getElementById("receipt-form").addEventListener("submit",function(e){
      e.preventDefault();
      var btn=document.getElementById("rc-btn"); btn.disabled=true;
      var submitted={category:val("rc-category"),amount:Number(val("rc-amount")),
        date:val("rc-date")||"",reference:val("rc-ref")||"",
        session:val("fee-session"),term:val("fee-term")};
      var file=document.getElementById("rc-file").files[0];
      uploadPrivateFile(file,"receipts/"+state.user.id).then(function(path){
        return sb.from("fee_payments").insert({
          student_user_id:state.user.id, payer_id:state.user.id,
          category:val("rc-category"), amount:Number(val("rc-amount")),
          session_name:val("fee-session"), term_name:val("fee-term"),
          method:"manual", status:"pending", reference:val("rc-ref")||null,
          paid_on:val("rc-date")||null, receipt_path:path, note:val("rc-note")||null
        });
      }).then(function(r){
        btn.disabled=false;
        if(r&&r.error){dashMsg("fees-msg","Could not submit receipt. "+(r.error.message||""));return;}
        try{sessionStorage.setItem("qrc_last_receipt",JSON.stringify(submitted));}catch(err){}
        go("portal/fees-submitted");
      },function(err){
        btn.disabled=false;
        dashMsg("fees-msg","Could not submit receipt. "+(err.message||"Please try again."));
      });
    });
    document.getElementById("pay-online").addEventListener("click",function(){
      var sel=document.getElementById("online-fee");
      var opt=sel.options[sel.selectedIndex];
      if(!opt||!opt.value){dashMsg("fees-msg","No fee is available to pay online for this term yet.");return;}
      if(!settings.paystack_public_key){
        dashMsg("fees-msg","Online payment is not enabled yet. Please pay by bank transfer and submit your receipt.");
        return;
      }
      var amount=Number(opt.getAttribute("data-amount"));
      var reference="QRC-"+Date.now()+"-"+Math.random().toString(36).slice(2,8).toUpperCase();
      var btn=this; btn.disabled=true;
      sb.from("fee_payments").insert({
        student_user_id:state.user.id, payer_id:state.user.id,
        fee_item_id:opt.value, category:opt.getAttribute("data-name"),
        amount:amount, session_name:val("fee-session"), term_name:val("fee-term"),
        method:"online", status:"pending", reference:reference
      }).then(function(r){
        if(r.error){btn.disabled=false;dashMsg("fees-msg","Could not start online payment.");return;}
        function openCheckout(){
          btn.disabled=false;
          var handler=window.PaystackPop.setup({
            key:settings.paystack_public_key,
            email:state.user.email, amount:Math.round(amount*100),
            currency:"NGN", ref:reference,
            callback:function(){
              dashMsg("fees-msg","Payment received by Paystack. The school office will confirm it and your balance will update.",true);
              loadAll();
            },
            onClose:function(){loadAll();}
          });
          handler.openIframe();
        }
        if(window.PaystackPop){openCheckout();return;}
        var s=document.createElement("script");
        s.src="https://js.paystack.co/v1/inline.js";
        s.onload=openCheckout;
        s.onerror=function(){btn.disabled=false;dashMsg("fees-msg","Could not load Paystack. Please pay by bank transfer.");};
        document.body.appendChild(s);
      });
    });
    loadAll();
  });
}

/* Fresh success page after a transfer receipt is submitted, so the
   confirmation is unmissable instead of a small note at the top of
   the Fees page. Details are kept in sessionStorage so a refresh
   on this page still shows them; a direct visit with no recent
   submission shows the same page without invented details. */
function pageReceiptSubmitted(){
  var d=null;
  try{ d=JSON.parse(sessionStorage.getItem("qrc_last_receipt")||"null"); }catch(e){ d=null; }
  function row(label,value){
    return value?'<div class="receipt-success-row"><span>'+esc(label)+'</span><b>'+esc(value)+'</b></div>':"";
  }
  var dateText="";
  if(d&&d.date){
    var dt=new Date(d.date+"T00:00:00");
    dateText=isNaN(dt)?d.date:dt.toLocaleDateString("en-NG",{day:"numeric",month:"long",year:"numeric"});
  }
  var details=d
    ? '<div class="receipt-success-details">'+
      row("Amount",money(d.amount))+
      row("Category",d.category)+
      row("Date paid",dateText)+
      row("Session / Term",[d.session,d.term].filter(Boolean).join(" \u00b7 "))+
      row("Transfer reference",d.reference)+
      '<div class="receipt-success-row"><span>Status</span>'+
      '<span class="receipt-pending-pill"><span class="receipt-pending-dot" aria-hidden="true"></span>Pending approval</span></div>'+
      '</div>'
    : '<p class="receipt-success-text">Your receipt is with the school office for review. '+
      'You can see it any time under Payment History on the Fees page.</p>';
  portalChrome("fees",
    '<div class="receipt-success-wrap"><section class="card receipt-success-card" aria-live="polite">'+
    '<div class="receipt-tick" aria-hidden="true"><svg viewBox="0 0 52 52" focusable="false">'+
    '<circle class="receipt-tick-circle" cx="26" cy="26" r="24" fill="none"/>'+
    '<path class="receipt-tick-check" fill="none" d="M14 27l8 8 16-17"/></svg></div>'+
    '<h2 class="sans receipt-success-title">Receipt Submitted</h2>'+
    '<p class="receipt-success-text">Thank you. The school office will review and approve it. '+
    'Your balance will update once it is approved.</p>'+
    details+
    '<div class="receipt-success-actions">'+
    '<a class="btn" href="#/portal/'+(isAdmin()?"payments-admin":"fees")+'">'+(isAdmin()?"Back to Payments":"Back to Fees")+'</a>'+
    '<a class="btn alt" href="#/portal/dashboard">Go to Dashboard</a>'+
    '</div></section></div>');
}

/* Fresh success page after subject registration is saved, listing
   the registered subjects so the confirmation is unmissable instead
   of a small note at the top of the registration page. Details are
   kept in sessionStorage so a refresh still shows them; a direct
   visit with no recent save shows the same page without invented
   details. */
function pageSubjectsRegistered(){
  var d=null;
  try{ d=JSON.parse(sessionStorage.getItem("qrc_last_subject_registration")||"null"); }catch(e){ d=null; }
  var subjects=(d&&Array.isArray(d.subjects))?d.subjects:[];
  pagerReset("subjects-registered-list");
  function row(label,value){
    return value?'<div class="receipt-success-row"><span>'+esc(label)+'</span><b>'+esc(value)+'</b></div>':"";
  }
  function renderPage(){
  var details="";
  if(d){
    details='<div class="receipt-success-details">'+
      row("Student",d.studentName)+
      row("Session / Term",[d.session,d.term].filter(Boolean).join(" \u00b7 "))+
      row("Subjects registered",String(subjects.length))+
      '</div>'+
      (subjects.length
        ? '<h3 class="sans subject-success-heading">Registered Subjects</h3>'+
          '<ul class="subject-success-list">'+pagerSlice("subjects-registered-list",subjects).map(function(name){
            return '<li><span class="subject-success-check" aria-hidden="true">&#10003;</span>'+esc(name)+'</li>';
          }).join("")+'</ul>'+pagerHtml("subjects-registered-list",subjects.length)
        : '<p class="receipt-success-text">No subjects are currently selected for this term. '+
          'Go back to Subject Registration to choose subjects.</p>');
  }else{
    details='<p class="receipt-success-text">You can see or change the registered subjects any time '+
      'on the Subject Registration page.</p>';
  }
  portalChrome("subject-registration",
    '<div class="receipt-success-wrap"><section class="card receipt-success-card" aria-live="polite">'+
    '<div class="receipt-tick" aria-hidden="true"><svg viewBox="0 0 52 52" focusable="false">'+
    '<circle class="receipt-tick-circle" cx="26" cy="26" r="24" fill="none"/>'+
    '<path class="receipt-tick-check" fill="none" d="M14 27l8 8 16-17"/></svg></div>'+
    '<h2 class="sans receipt-success-title">Subject Registration Saved</h2>'+
    '<p class="receipt-success-text">Your subject registration has been saved successfully.'+
    (d&&d.studentName?' The subjects below are now registered for '+esc(d.studentName)+'.':"")+'</p>'+
    details+
    '<div class="receipt-success-actions">'+
    '<a class="btn" href="#/portal/subject-registration">Back to Subject Registration</a>'+
    '<a class="btn alt" href="#/portal/dashboard">Go to Dashboard</a>'+
    '</div></section></div>');
  pagerBind(document,"subjects-registered-list",renderPage);
  }
  renderPage();
}

function pagePaymentsAdmin(){
  portalChrome("payments-admin",
    '<h2 class="sans">Payments</h2><div id="pay-msg"></div>'+
    '<div class="card" style="margin-bottom:1rem"><h3>Set a Fee</h3>'+
    '<form id="fee-item-form"><div class="dash-grid">'+
    '<label>Fee name<input id="fi-name" required maxlength="120" placeholder="School Fees"></label>'+
    '<label>Category<input id="fi-category" maxlength="80" value="School Fees"></label>'+
    '<label>Class<select id="fi-class">'+classOptions("","All classes")+'</select></label>'+
    '<label>Amount (\u20A6)<input id="fi-amount" type="number" min="0" step="any" required></label>'+
    '<label>Session<select id="fi-session">'+sessionOptions(admissionSessions()[0])+'</select></label>'+
    '<label>Term<select id="fi-term">'+termOptions("First Term")+'</select></label>'+
    '</div><p><button class="btn">Add Fee</button></p></form><div id="fee-items-list"></div></div>'+
    '<h3 class="sans">Submitted Payments</h3>'+
    '<label for="payments-search">Search payments</label>'+
    '<input id="payments-search" type="search" placeholder="Category, reference, session, term or status" autocomplete="off">'+
    '<div id="payments-list" style="margin-top:1rem">'+emptyBox("Loading...")+"</div>");
  var feeItemRows=[], paymentRows=[];
  pagerReset("admin-fee-items"); pagerReset("admin-payments");
  function renderFeeItems(){
      var el=document.getElementById("fee-items-list"); if(!el) return;
      el.innerHTML=feeItemRows.length
        ? '<div class="tablewrap"><table><thead><tr><th>Fee</th><th>Class</th><th>Session / Term</th><th>Amount</th><th>Active</th><th></th></tr></thead><tbody>'+
          pagerSlice("admin-fee-items",feeItemRows).map(function(f){
            return "<tr><td>"+esc(f.name)+"</td><td>"+esc(f.class_name||"All")+"</td><td>"+
            esc(f.session_name+" / "+f.term_name)+"</td><td>"+money(f.amount)+"</td><td>"+
            (f.is_active?"Yes":"No")+'</td><td><button type="button" class="btn small alt" data-fee-toggle="'+esc(f.id)+'" data-active="'+(f.is_active?"1":"")+'">'+
            (f.is_active?"Hide":"Show")+"</button></td></tr>";
          }).join("")+"</tbody></table></div>"+pagerHtml("admin-fee-items",feeItemRows.length)
        : emptyBox("No fees set yet.");
      pagerBind(el,"admin-fee-items",renderFeeItems);
      Array.prototype.forEach.call(el.querySelectorAll("[data-fee-toggle]"),function(b){
        b.addEventListener("click",function(){
          sb.from("fee_items").update({is_active:!b.getAttribute("data-active")})
            .eq("id",b.getAttribute("data-fee-toggle")).then(load);
        });
      });
  }
  function renderPayments(){
      var el=document.getElementById("payments-list"); if(!el) return;
      if(!paymentRows.length){el.innerHTML=emptyBox("No payments submitted yet.");return;}
      var shown=paymentRows.filter(function(p){
        return searchMatch(val("payments-search"),[p.category,p.note,p.amount,
          p.session_name,p.term_name,p.method,p.reference,p.status,
          p.paid_on,(p.created_at||"").slice(0,10)]);});
      if(!shown.length){el.innerHTML=emptyBox("No payments match that search.");return;}
      el.innerHTML='<div class="tablewrap"><table><thead><tr><th>Date</th><th>Category</th><th>Amount</th><th>Session / Term</th><th>Method</th><th>Reference</th><th>Status</th><th>Receipt</th><th>Review</th></tr></thead><tbody>'+
        pagerSlice("admin-payments",shown).map(function(p){
          return "<tr><td>"+esc(p.paid_on||(p.created_at||"").slice(0,10))+"</td><td>"+esc(p.category)+
          (p.note?"<br><small>"+esc(p.note)+"</small>":"")+"</td><td>"+money(p.amount)+"</td><td>"+
          esc(p.session_name+" / "+p.term_name)+"</td><td>"+esc(p.method)+"</td><td>"+esc(p.reference||"")+
          '</td><td><span class="tag">'+esc(p.status)+"</span></td>"+
          "<td>"+(p.receipt_path?'<button type="button" class="btn small alt" data-receipt="'+esc(p.receipt_path)+'">View</button>':"")+"</td>"+
          '<td>'+(p.status==="pending"
            ? '<button type="button" class="btn small" data-approve="'+esc(p.id)+'">Approve</button> '+
              '<button type="button" class="btn small alt" data-reject="'+esc(p.id)+'">Reject</button>'
            : "")+"</td></tr>";
        }).join("")+"</tbody></table></div>"+pagerHtml("admin-payments",shown.length);
      pagerBind(el,"admin-payments",renderPayments);
      Array.prototype.forEach.call(el.querySelectorAll("[data-receipt]"),function(b){
        b.addEventListener("click",function(){openPrivateFile(b.getAttribute("data-receipt"));});
      });
      [["data-approve","approved"],["data-reject","rejected"]].forEach(function(pair){
        Array.prototype.forEach.call(el.querySelectorAll("["+pair[0]+"]"),function(b){
          b.addEventListener("click",function(){
            sb.from("fee_payments").update({status:pair[1],reviewed_by:state.user.id})
              .eq("id",b.getAttribute(pair[0])).then(function(r2){
                if(r2.error) dashMsg("pay-msg","Could not update that payment.");
                else{dashMsg("pay-msg","Payment "+pair[1]+".",true);load();}
              });
          });
        });
      });
  }
  function load(){
    sb.from("fee_items").select("*").order("created_at",{ascending:false}).limit(1000).then(function(r){
      var el=document.getElementById("fee-items-list"); if(!el) return;
      if(r.error){el.innerHTML=setupMissing(r.error)?setupNote():emptyBox("Fees could not be loaded.");return;}
      feeItemRows=r.data||[]; renderFeeItems();
    });
    sb.from("fee_payments").select("*").order("created_at",{ascending:false}).limit(1000)
    .then(function(r){
      var el=document.getElementById("payments-list"); if(!el) return;
      if(r.error){el.innerHTML=setupMissing(r.error)?setupNote():emptyBox("Payments could not be loaded.");return;}
      paymentRows=r.data||[]; renderPayments();
    });
  }
  document.getElementById("payments-search").addEventListener("input",function(){
    pagerReset("admin-payments"); renderPayments();
  });
  document.getElementById("fee-item-form").addEventListener("submit",function(e){
    e.preventDefault();
    sb.from("fee_items").insert({
      name:val("fi-name"), category:val("fi-category")||"School Fees",
      class_name:val("fi-class")||null, amount:Number(val("fi-amount")),
      session_name:val("fi-session"), term_name:val("fi-term"),
      created_by:state.user.id
    }).then(function(r){
      if(r.error){dashMsg("pay-msg","Could not add fee. "+(r.error.message||""));return;}
      dashMsg("pay-msg","Fee added. Students will see it on their Fees page.",true);
      e.target.reset(); load();
    });
  });
  load();
}

/* ----- Learning resources ----- */
function pageResources(){
  var canUpload=hasRole("teacher")||isAdmin();
  portalChrome("resources",
    '<h2 class="sans">Learning Resources</h2><div id="res-msg"></div>'+
    (canUpload
      ? '<div class="card" style="margin-bottom:1rem"><h3>Share a Resource</h3>'+
        '<form id="resource-form"><div class="dash-grid">'+
        '<label>Title<input id="lr-title" required maxlength="160"></label>'+
        '<label>Subject<select id="lr-subject">'+subjectOptions("")+'</select></label>'+
        '<label>Type<select id="lr-type"><option>Notes</option><option>Past Questions</option><option>Video</option><option>Audio</option><option>Document</option><option>Link</option><option>Other</option></select></label>'+
        '<label>Class<select id="lr-class">'+classOptions("","All classes")+'</select></label>'+
        '<label>File<input id="lr-file" type="file"></label>'+
        '<label>Or link<input id="lr-url" type="url" placeholder="https://"></label>'+
        '</div><label>Description<textarea id="lr-desc" rows="2" maxlength="1000"></textarea></label>'+
        '<p><button class="btn" id="lr-btn">Share Resource</button></p></form></div>'
      : "")+
    '<div class="dash-filters"><label>Subject<select id="lr-f-subject"><option value="">All subjects</option>'+
    subjectNames().map(function(s){return "<option>"+esc(s)+"</option>";}).join("")+'</select></label>'+
    '<label>Type<select id="lr-f-type"><option value="">All types</option><option>Notes</option><option>Past Questions</option><option>Video</option><option>Audio</option><option>Document</option><option>Link</option><option>Other</option></select></label>'+
    '<label>Search resources<input id="lr-search" type="search" placeholder="Title, subject or class" autocomplete="off"></label></div>'+
    '<div id="resources-list">'+emptyBox("Loading...")+"</div>");
  var rows=[];
  pagerReset("resources");
  function renderList(){
    var box=document.getElementById("resources-list"); if(!box) return;
    var subj=val("lr-f-subject"), type=val("lr-f-type"), q=val("lr-search");
    var shown=rows.filter(function(r){
      return (!subj||searchMatch(subj,[r.subject_name]))&&
        (!type||searchMatch(type,[r.resource_type]))&&
        searchMatch(q,[r.title,r.description,r.subject_name,r.resource_type,
          r.class_name||"All classes"]);});
    if(!shown.length){box.innerHTML=emptyBox(rows.length
      ? "No learning resources match that search."
      : "No learning resources here yet.");return;}
    box.innerHTML='<div class="grid">'+pagerSlice("resources",shown).map(function(r){
      return '<article class="card"><span class="tag rose">'+esc(r.resource_type)+'</span> '+
      (r.subject_name?'<span class="tag">'+esc(r.subject_name)+"</span>":"")+
      "<h3>"+esc(r.title)+"</h3><p>"+esc(r.description||"")+"</p>"+
      '<p class="sans">'+esc(r.class_name||"All classes")+" &middot; "+esc((r.created_at||"").slice(0,10))+"</p>"+
      (r.file_path?'<button type="button" class="btn small" data-download="'+esc(r.file_path)+'">Download</button>':"")+
      (r.external_url?' <a class="btn small alt" target="_blank" rel="noopener" href="'+esc(r.external_url)+'">Open Link</a>':"")+
      "</article>";
    }).join("")+"</div>"+pagerHtml("resources",shown.length);
    pagerBind(box,"resources",renderList);
    Array.prototype.forEach.call(box.querySelectorAll("[data-download]"),function(b){
      b.addEventListener("click",function(){openPrivateFile(b.getAttribute("data-download"));});
    });
  }
  function load(){
    sb.from("learning_resources").select("*").order("created_at",{ascending:false}).limit(1000)
    .then(function(r){
      if(r.error){
        document.getElementById("resources-list").innerHTML=
          setupMissing(r.error)?setupNote():emptyBox("Resources could not be loaded.");
        return;
      }
      rows=r.data||[]; renderList();
    });
  }
  document.getElementById("lr-f-subject").addEventListener("change",function(){pagerReset("resources");renderList();});
  document.getElementById("lr-f-type").addEventListener("change",function(){pagerReset("resources");renderList();});
  document.getElementById("lr-search").addEventListener("input",function(){pagerReset("resources");renderList();});
  if(canUpload){
    document.getElementById("resource-form").addEventListener("submit",function(e){
      e.preventDefault();
      var btn=document.getElementById("lr-btn"); btn.disabled=true;
      var file=document.getElementById("lr-file").files[0];
      uploadPrivateFile(file,"resources/"+state.user.id).then(function(path){
        return sb.from("learning_resources").insert({
          title:val("lr-title"), subject_name:val("lr-subject")||null,
          resource_type:val("lr-type"), class_name:val("lr-class")||null,
          description:val("lr-desc")||null, file_path:path,
          external_url:val("lr-url")||null, uploaded_by:state.user.id
        });
      }).then(function(r){
        btn.disabled=false;
        if(r&&r.error){dashMsg("res-msg","Could not share resource. "+(r.error.message||""));return;}
        dashMsg("res-msg","Resource shared.",true); e.target.reset(); load();
      },function(err){
        btn.disabled=false; dashMsg("res-msg","Could not share resource. "+(err.message||""));
      });
    });
  }
  load();
}

/* ----- Online classes + assignments ----- */
function pageOnlineClasses(){
  var canTeach=hasRole("teacher")||isAdmin();
  portalChrome("online-classes",
    '<h2 class="sans">Online Classes</h2><div id="oc-msg"></div>'+
    (canTeach
      ? '<div class="card" style="margin-bottom:1rem"><h3>Schedule an Online Class</h3>'+
        '<form id="class-form"><div class="dash-grid">'+
        '<label>Title<input id="oc-title" required maxlength="160"></label>'+
        '<label>Subject<select id="oc-subject">'+subjectOptions("")+'</select></label>'+
        '<label>Class<select id="oc-class">'+classOptions("","All classes")+'</select></label>'+
        '<label>Date and time<input id="oc-when" type="datetime-local" required></label>'+
        '<label>Join link<input id="oc-url" type="url" placeholder="https://"></label>'+
        '</div><label>Description<textarea id="oc-desc" rows="2" maxlength="1000"></textarea></label>'+
        '<p><button class="btn">Schedule Class</button></p></form></div>'+
        '<div class="card" style="margin-bottom:1rem"><h3>Create Assignment</h3>'+
        '<form id="assignment-form"><div class="dash-grid">'+
        '<label>Title<input id="as-title" required maxlength="160"></label>'+
        '<label>Subject<select id="as-subject">'+subjectOptions("")+'</select></label>'+
        '<label>Class<select id="as-class">'+classOptions("","All classes")+'</select></label>'+
        '<label>Due date<input id="as-due" type="datetime-local"></label>'+
        '<label>Attachment<input id="as-file" type="file"></label>'+
        '</div><label>Instructions<textarea id="as-desc" rows="3" maxlength="2000"></textarea></label>'+
        '<p><button class="btn" id="as-btn">Create Assignment</button></p></form></div>'
      : "")+
    '<h3 class="sans">Classes</h3><div id="classes-list">'+emptyBox("Loading...")+'</div>'+
    '<h3 class="sans" style="margin-top:1.6rem">Assignments</h3><div id="assignments-list">'+emptyBox("Loading...")+"</div>"+
    (canTeach?'<h3 class="sans" style="margin-top:1.6rem">Student Submissions</h3><div id="submissions-list">'+emptyBox("Loading...")+"</div>":""));
  var classRows=[], assignmentRows=[], mySubmissions={}, submissionRows=[];
  pagerReset("online-classes"); pagerReset("assignments"); pagerReset("submissions");
  function fmtWhen(iso){
    if(!iso) return "";
    try{return new Date(iso).toLocaleString("en-NG",{timeZone:"Africa/Lagos",
      day:"numeric",month:"short",year:"numeric",hour:"numeric",minute:"2-digit"});}
    catch(e){return iso.slice(0,16).replace("T"," ");}
  }
  function renderClasses(){
      var box=document.getElementById("classes-list"); if(!box) return;
      if(!classRows.length){box.innerHTML=emptyBox("No online classes scheduled yet.");return;}
      box.innerHTML='<div class="grid">'+pagerSlice("online-classes",classRows).map(function(c){
        return '<article class="card"><span class="tag rose">'+esc(c.subject_name||"Class")+"</span>"+
        "<h3>"+esc(c.title)+'</h3><p class="sans">'+esc(fmtWhen(c.starts_at))+"<br>"+
        esc(c.class_name||"All classes")+"</p><p>"+esc(c.description||"")+"</p>"+
        (c.join_url?'<a class="btn small" target="_blank" rel="noopener" href="'+esc(c.join_url)+'">Join Class</a>':"")+
        "</article>";
      }).join("")+"</div>"+pagerHtml("online-classes",classRows.length);
      pagerBind(box,"online-classes",renderClasses);
  }
  function loadClasses(){
    sb.from("online_classes").select("*").order("starts_at",{ascending:false}).limit(1000)
    .then(function(r){
      var box=document.getElementById("classes-list"); if(!box) return;
      if(r.error){box.innerHTML=setupMissing(r.error)?setupNote():emptyBox("Online classes could not be loaded.");return;}
      classRows=r.data||[]; renderClasses();
    });
  }
  function renderAssignments(){
      var box=document.getElementById("assignments-list"); if(!box) return;
      if(!assignmentRows.length){box.innerHTML=emptyBox("No assignments yet.");return;}
      var mine=mySubmissions;
      box.innerHTML=pagerSlice("assignments",assignmentRows).map(function(a){
        var sub=mine[a.id];
        return '<article class="card" style="margin-bottom:1rem"><span class="tag rose">'+
        esc(a.subject_name||"Assignment")+'</span> <span class="tag">'+esc(a.class_name||"All classes")+"</span>"+
        "<h3>"+esc(a.title)+'</h3><p>'+esc(a.instructions||"")+'</p>'+
        '<p class="sans">'+(a.due_at?"Due: "+esc(fmtWhen(a.due_at)):"")+"</p>"+
        (a.file_path?'<p><button type="button" class="btn small alt" data-download="'+esc(a.file_path)+'">Download Attachment</button></p>':"")+
        (hasRole("student")
          ? (sub
            ? '<div class="msg ok">Submitted'+(sub.grade?" &middot; Grade: <b>"+esc(sub.grade)+"</b>":"")+
              (sub.feedback?"<br>Teacher feedback: "+esc(sub.feedback):"")+"</div>"
            : "")+
            '<form class="submit-assignment" data-assignment="'+esc(a.id)+'"><div class="dash-grid">'+
            '<label>Your title<input name="title" maxlength="160"></label>'+
            '<label>File<input name="file" type="file"></label></div>'+
            '<label>Message<textarea name="message" rows="3" maxlength="2000"></textarea></label>'+
            '<p><button class="btn small">'+(sub?"Update Submission":"Submit Assignment")+"</button></p></form>"
          : "")+
        "</article>";
      }).join("")+pagerHtml("assignments",assignmentRows.length);
      pagerBind(box,"assignments",renderAssignments);
      Array.prototype.forEach.call(box.querySelectorAll("[data-download]"),function(b){
        b.addEventListener("click",function(){openPrivateFile(b.getAttribute("data-download"));});
      });
      Array.prototype.forEach.call(box.querySelectorAll(".submit-assignment"),function(form){
        form.addEventListener("submit",function(e){
          e.preventDefault();
          var btn=form.querySelector("button"); btn.disabled=true;
          var file=form.querySelector('[name="file"]').files[0];
          uploadPrivateFile(file,"assignments/submissions/"+state.user.id).then(function(path){
            var payload={
              assignment_id:form.getAttribute("data-assignment"),
              student_user_id:state.user.id,
              title:form.querySelector('[name="title"]').value.trim()||null,
              message:form.querySelector('[name="message"]').value.trim()||null,
              status:"submitted"
            };
            if(path) payload.file_path=path;
            return sb.from("assignment_submissions")
              .upsert(payload,{onConflict:"assignment_id,student_user_id"});
          }).then(function(r2){
            btn.disabled=false;
            if(r2&&r2.error){dashMsg("oc-msg","Could not submit assignment. "+(r2.error.message||""));return;}
            dashMsg("oc-msg","Assignment submitted.",true); loadAssignments();
          },function(err){
            btn.disabled=false; dashMsg("oc-msg","Could not submit assignment. "+(err.message||""));
          });
        });
      });
  }
  function loadAssignments(){
    Promise.all([
      sb.from("assignments").select("*").order("created_at",{ascending:false}).limit(1000),
      hasRole("student")
        ? sb.from("assignment_submissions").select("*").eq("student_user_id",state.user.id)
        : Promise.resolve({data:[]})
    ]).then(function(res){
      var box=document.getElementById("assignments-list"); if(!box) return;
      var r=res[0];
      if(r.error){box.innerHTML=setupMissing(r.error)?setupNote():emptyBox("Assignments could not be loaded.");return;}
      assignmentRows=r.data||[];
      mySubmissions={};
      (res[1].data||[]).forEach(function(s){mySubmissions[s.assignment_id]=s;});
      renderAssignments();
    });
  }
  function renderSubmissions(){
      var box=document.getElementById("submissions-list"); if(!box) return;
      if(!submissionRows.length){box.innerHTML=emptyBox("No student submissions yet.");return;}
      box.innerHTML=pagerSlice("submissions",submissionRows).map(function(s){
        return '<article class="card" style="margin-bottom:1rem"><p class="sans"><b>'+
        esc(s.title||"Assignment submission")+'</b> <span class="tag">'+esc(s.status)+"</span><br>"+
        esc((s.created_at||"").slice(0,10))+"</p><p>"+esc(s.message||"")+"</p>"+
        (s.file_path?'<p><button type="button" class="btn small alt" data-download="'+esc(s.file_path)+'">View File</button></p>':"")+
        '<form class="grade-form" data-submission="'+esc(s.id)+'"><div class="dash-grid">'+
        '<label>Grade<input name="grade" maxlength="20" value="'+esc(s.grade||"")+'"></label>'+
        '<label>Feedback<input name="feedback" maxlength="500" value="'+esc(s.feedback||"")+'"></label></div>'+
        '<p><button class="btn small">Save Grade</button></p></form></article>';
      }).join("")+pagerHtml("submissions",submissionRows.length);
      pagerBind(box,"submissions",renderSubmissions);
      Array.prototype.forEach.call(box.querySelectorAll("[data-download]"),function(b){
        b.addEventListener("click",function(){openPrivateFile(b.getAttribute("data-download"));});
      });
      Array.prototype.forEach.call(box.querySelectorAll(".grade-form"),function(form){
        form.addEventListener("submit",function(e){
          e.preventDefault();
          sb.from("assignment_submissions").update({
            grade:form.querySelector('[name="grade"]').value.trim()||null,
            feedback:form.querySelector('[name="feedback"]').value.trim()||null,
            status:"graded"
          }).eq("id",form.getAttribute("data-submission")).then(function(r2){
            if(r2.error) dashMsg("oc-msg","Could not save grade.");
            else{dashMsg("oc-msg","Grade saved. The student will see it.",true);loadSubmissions();}
          });
        });
      });
  }
  function loadSubmissions(){
    if(!canTeach) return;
    sb.from("assignment_submissions").select("*").order("created_at",{ascending:false}).limit(1000)
    .then(function(r){
      var box=document.getElementById("submissions-list"); if(!box) return;
      if(r.error){box.innerHTML=setupMissing(r.error)?setupNote():emptyBox("Submissions could not be loaded.");return;}
      submissionRows=r.data||[]; renderSubmissions();
    });
  }
  if(canTeach){
    document.getElementById("class-form").addEventListener("submit",function(e){
      e.preventDefault();
      sb.from("online_classes").insert({
        title:val("oc-title"), subject_name:val("oc-subject")||null,
        class_name:val("oc-class")||null,
        starts_at:new Date(val("oc-when")).toISOString(),
        join_url:val("oc-url")||null, description:val("oc-desc")||null,
        created_by:state.user.id
      }).then(function(r){
        if(r.error){dashMsg("oc-msg","Could not schedule class. "+(r.error.message||""));return;}
        dashMsg("oc-msg","Online class scheduled.",true); e.target.reset(); loadClasses();
      });
    });
    document.getElementById("assignment-form").addEventListener("submit",function(e){
      e.preventDefault();
      var btn=document.getElementById("as-btn"); btn.disabled=true;
      var file=document.getElementById("as-file").files[0];
      uploadPrivateFile(file,"assignments/"+state.user.id).then(function(path){
        return sb.from("assignments").insert({
          title:val("as-title"), subject_name:val("as-subject")||null,
          class_name:val("as-class")||null,
          due_at:val("as-due")?new Date(val("as-due")).toISOString():null,
          instructions:val("as-desc")||null, file_path:path,
          created_by:state.user.id
        });
      }).then(function(r){
        btn.disabled=false;
        if(r&&r.error){dashMsg("oc-msg","Could not create assignment. "+(r.error.message||""));return;}
        dashMsg("oc-msg","Assignment created.",true); e.target.reset(); loadAssignments();
      },function(err){
        btn.disabled=false; dashMsg("oc-msg","Could not create assignment. "+(err.message||""));
      });
    });
  }
  loadClasses(); loadAssignments(); loadSubmissions();
}

/* ----- shared subject registration ----- */
function pageSubjectRegistration(){
  var canTeach=hasRole("teacher")||isAdmin();
  portalChrome("subject-registration",
    '<h2 class="sans">Subject Registration</h2><div id="subj-msg"></div>'+
    (canTeach?'<div class="student-search-wrap"><label for="subj-student-search">Search student</label>'+
    '<input id="subj-student-search" type="search" placeholder="Name, class, admission number or email" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="subj-student-suggestions" aria-autocomplete="list">'+
    '<div class="student-suggestions" id="subj-student-suggestions" role="listbox" hidden></div></div>'+
    '<label for="subj-student">Select student</label><select id="subj-student"><option value="">Loading students...</option></select><p class="subject-pager-note" id="subj-student-note"></p>':"")+
    '<div class="dash-filters"><label>Session<select id="subj-session">'+sessionOptions(admissionSessions()[0])+'</select></label>'+
    '<label>Term<select id="subj-term">'+termOptions("First Term")+'</select></label></div>'+
    '<div id="subj-box">'+emptyBox("Loading...")+"</div>");
  var settings={}, students=[], targetId=canTeach?null:state.user.id, targetClass=null, targetName=canTeach?null:((state.profile&&state.profile.full_name)||null);
  /* Selections live here, not only in the DOM, so ticking subjects
     on page 1 and moving to page 2 never loses them. */
  var selectedSubjects={}, registeredRows=[], registrationLoaded=false;
  pagerReset("subject-registration");
  loadSubjectNames().then(function(){
    if(registrationLoaded&&document.getElementById("subj-box")) renderSubjects();
  });
  function renderSubjects(registered){
    if(registered){
      registrationLoaded=true;
      registeredRows=registered;
      selectedSubjects={};
      registered.forEach(function(r){
        var match=subjectNames().filter(function(x){
          return x.toLowerCase()===String(r.subject_name||"").toLowerCase();})[0];
        selectedSubjects[match||r.subject_name]=true;
      });
    }
    registered=registeredRows;
    var box=document.getElementById("subj-box"); if(!box) return;
    if(canTeach&&!targetId){box.innerHTML=emptyBox("Select a student to register subjects for them.");return;}
    var open=settings.subject_registration_open!==false;
    var byName={};
    registered.forEach(function(r){byName[r.subject_name.toLowerCase()]=r;});
    box.innerHTML=
      (open
        ? '<div class="msg ok">Subject registration is open.</div>'
        : '<div class="msg info">Subject registration is currently closed by the school office.'+
          (canTeach?" Teachers and admins can still update registrations.":"")+"</div>")+
      '<p class="subject-pager-note" id="subj-selected-count"></p>'+
      '<div class="subject-grid">'+pagerSlice("subject-registration",subjectNames()).map(function(s){
        var reg=byName[s.toLowerCase()];
        return '<label class="subject-check"><input type="checkbox" value="'+esc(s)+'"'+
          (selectedSubjects[s]?" checked":"")+((!open&&!canTeach)?" disabled":"")+"> <span>"+esc(s)+
          (reg?' <small>registered by '+esc(reg.registered_by_role||"school")+"</small>":"")+
          "</span></label>";
      }).join("")+"</div>"+pagerHtml("subject-registration",subjectNames().length)+
      ((open||canTeach)?'<p style="margin-top:1rem"><button type="button" class="btn" id="subj-save">Save Subject Registration</button></p>':"");
    function paintSelectedCount(){
      var el=document.getElementById("subj-selected-count");
      var n=Object.keys(selectedSubjects).length;
      if(el) el.textContent=n+" subject(s) selected. Selections are kept when you move between pages.";
    }
    paintSelectedCount();
    Array.prototype.forEach.call(box.querySelectorAll('input[type="checkbox"]'),function(c){
      c.addEventListener("change",function(){
        if(c.checked) selectedSubjects[c.value]=true;
        else delete selectedSubjects[c.value];
        paintSelectedCount();
      });
    });
    pagerBind(box,"subject-registration",function(){renderSubjects();});
    var save=document.getElementById("subj-save");
    if(!save) return;
    save.addEventListener("click",function(){
      save.disabled=true;
      var checked=Object.keys(selectedSubjects);
      var checkedLower=checked.map(function(s){return s.toLowerCase();});
      var toAdd=checked.filter(function(s){return !byName[s.toLowerCase()];});
      var toRemove=registered.filter(function(r){
        return checkedLower.indexOf(r.subject_name.toLowerCase())<0;});
      var role=primaryRole();
      var ops=[];
      if(toAdd.length) ops.push(sb.from("student_subjects").insert(toAdd.map(function(s){
        return {
          student_user_id:targetId, subject_name:s, class_name:targetClass,
          session_name:val("subj-session"), term_name:val("subj-term"),
          registered_by:state.user.id,
          registered_by_role:role==="super_admin"?"super_admin":role
        };
      })));
      toRemove.forEach(function(r){
        ops.push(sb.from("student_subjects").delete().eq("id",r.id));
      });
      var savedDetails={
        subjects:checked.slice(),
        studentName:canTeach?targetName:null,
        session:val("subj-session"), term:val("subj-term")
      };
      Promise.all(ops).then(function(results){
        save.disabled=false;
        var failed=results.filter(function(r){return r&&r.error;})[0];
        if(failed){dashMsg("subj-msg","Could not save registration. "+(failed.error.message||""));return;}
        try{sessionStorage.setItem("qrc_last_subject_registration",JSON.stringify(savedDetails));}catch(err){}
        go("portal/subjects-registered");
      },function(err){
        save.disabled=false; dashMsg("subj-msg","Could not save registration. "+(err.message||""));
      });
    });
  }
  function loadRegistered(){
    if(canTeach&&!targetId){renderSubjects([]);return;}
    sb.from("student_subjects").select("*").eq("student_user_id",targetId)
      .eq("session_name",val("subj-session")).eq("term_name",val("subj-term"))
      .order("subject_name").then(function(r){
        if(r.error){
          document.getElementById("subj-box").innerHTML=
            setupMissing(r.error)?setupNote():emptyBox("Subject registration could not be loaded.");
          return;
        }
        renderSubjects(r.data||[]);
      });
  }
  document.getElementById("subj-session").addEventListener("change",function(){pagerReset("subject-registration");loadRegistered();});
  document.getElementById("subj-term").addEventListener("change",function(){pagerReset("subject-registration");loadRegistered();});
  dashSettings().then(function(s){
    settings=s;
    if(s.current_session) document.getElementById("subj-session").value=s.current_session;
    if(s.current_term) document.getElementById("subj-term").value=s.current_term;
    if(canTeach){
      /* The RPC (migration 020) returns every student-role account,
         including incomplete registrations. Until 020 is run the old
         RPC only returns student_details rows, so for Admin/Super
         Admin also merge profiles + student roles here (admins can
         read both) — that is why searching e.g. "sunday" found
         nobody when that account had no details row yet. */
      Promise.all([
        sb.rpc("list_students_for_registration"),
        sb.from("profiles").select("id,full_name,email,phone").limit(1000),
        isAdmin()
          ? sb.from("user_roles").select("user_id").eq("role","student").limit(1000)
          : Promise.resolve({data:[]})
      ]).then(function(results){
        var r=results[0];
        var sel=document.getElementById("subj-student"); if(!sel) return;
        var searchInput=document.getElementById("subj-student-search");
        var suggBox=document.getElementById("subj-student-suggestions");
        if(r.error&&!(results[2].data||[]).length){
          sel.innerHTML='<option value="">Students could not be loaded</option>';
          document.getElementById("subj-box").innerHTML=
            setupMissing(r.error)?setupNote():emptyBox("Students could not be loaded.");
          return;
        }
        var profilesById={};
        (results[1].data||[]).forEach(function(profile){
          profilesById[profile.id]=profile;
        });
        var byId={};
        students=[];
        (r.data||[]).forEach(function(st){
          var profile=profilesById[st.user_id]||{};
          st.full_name=st.full_name||profile.full_name||profile.email||"Student";
          st.email=st.email||profile.email||"";
          st.phone=st.phone||profile.phone||"";
          if(st.details_complete==null) st.details_complete=true;
          byId[st.user_id]=st; students.push(st);
        });
        (results[2].data||[]).forEach(function(row){
          if(byId[row.user_id]) return;
          var profile=profilesById[row.user_id]||{};
          var st={user_id:row.user_id,
            full_name:profile.full_name||profile.email||"Student",
            current_class:null,admission_number:null,
            email:profile.email||"",phone:profile.phone||"",
            details_complete:false};
          byId[st.user_id]=st; students.push(st);
        });
        students.sort(function(a,b){
          return String(a.current_class||"~").localeCompare(String(b.current_class||"~"))||
            String(a.full_name||"").localeCompare(String(b.full_name||""));
        });
        function studentMeta(st){
          var bits=[];
          if(st.current_class) bits.push(st.current_class);
          if(st.admission_number) bits.push(st.admission_number);
          if(st.email) bits.push(st.email);
          if(st.details_complete===false) bits.push("Registration details incomplete");
          return bits.join(" \u00b7 ");
        }
        function studentOption(st){
          return '<option value="'+esc(st.user_id)+'">'+esc(st.full_name)+
            (st.current_class?" \u2014 "+esc(st.current_class):"")+
            (st.admission_number?" ("+esc(st.admission_number)+")":"")+"</option>";
        }
        function matchedStudents(){
          var q=searchInput?searchInput.value||"":"";
          return students.filter(function(st){
            return searchMatch(q,[st.full_name,st.current_class,
              st.admission_number,st.email,st.phone,
              st.details_complete===false?"registration incomplete":""]);
          });
        }
        var activeSuggestion=-1;
        function hideSuggestions(){
          if(suggBox){suggBox.hidden=true;suggBox.innerHTML="";}
          if(searchInput) searchInput.setAttribute("aria-expanded","false");
          activeSuggestion=-1;
        }
        function renderSuggestions(){
          if(!suggBox||!searchInput) return;
          var q=searchInput.value.trim();
          if(!q){hideSuggestions();return;}
          var matched=matchedStudents().slice(0,PAGE_SIZE);
          suggBox.innerHTML=matched.length
            ? matched.map(function(st,i){
                return '<button type="button" class="student-suggestion'+
                  (i===activeSuggestion?" active":"")+
                  '" role="option" data-student-id="'+esc(st.user_id)+'">'+
                  '<b>'+esc(st.full_name)+'</b>'+
                  (studentMeta(st)?'<span>'+esc(studentMeta(st))+'</span>':"")+
                  '</button>';
              }).join("")
            : '<div class="student-suggestions-empty">No student matches "'+
              esc(q)+'". Check the spelling, or search by class, admission number or email.</div>';
          suggBox.hidden=false;
          searchInput.setAttribute("aria-expanded","true");
          Array.prototype.forEach.call(
            suggBox.querySelectorAll("[data-student-id]"),function(btn){
              /* pointerdown fires before the input loses focus. */
              btn.addEventListener("pointerdown",function(e){
                e.preventDefault();
                selectStudent(btn.getAttribute("data-student-id"),true);
              });
            });
        }
        function renderStudentOptions(){
          var matched=matchedStudents();
          var shown=matched.slice(0,PAGE_SIZE);
          var selected=students.filter(function(x){return x.user_id===targetId;})[0];
          if(selected&&shown.indexOf(selected)<0) shown=[selected].concat(shown.slice(0,PAGE_SIZE-1));
          sel.innerHTML='<option value="">Select a student</option>'+shown.map(studentOption).join("");
          sel.value=targetId||"";
          var note=document.getElementById("subj-student-note");
          if(note) note.textContent=matched.length>PAGE_SIZE
            ? "Showing "+shown.length+" of "+matched.length+" students. Search by name, class, admission number or email to find the rest."
            : (searchInput&&searchInput.value.trim()
              ? matched.length+" student(s) found." : "");
        }
        function selectStudent(id,fromSearch){
          targetId=id||null;
          var st=students.filter(function(x){return x.user_id===targetId;})[0];
          targetClass=st?st.current_class:null;
          targetName=st?st.full_name:null;
          if(fromSearch&&st&&searchInput) searchInput.value=st.full_name||"";
          renderStudentOptions();
          sel.value=targetId||"";
          hideSuggestions();
          pagerReset("subject-registration");
          loadRegistered();
        }
        renderStudentOptions();
        renderSuggestions();
        if(searchInput){
          searchInput.addEventListener("input",function(){
            activeSuggestion=-1;
            renderStudentOptions();
            renderSuggestions();
          });
          searchInput.addEventListener("focus",renderSuggestions);
          searchInput.addEventListener("blur",function(){
            setTimeout(hideSuggestions,150);
          });
          searchInput.addEventListener("keydown",function(e){
            var items=suggBox
              ? suggBox.querySelectorAll("[data-student-id]") : [];
            if(e.key==="ArrowDown"||e.key==="ArrowUp"){
              if(!items.length) return;
              e.preventDefault();
              activeSuggestion=e.key==="ArrowDown"
                ? Math.min(activeSuggestion+1,items.length-1)
                : Math.max(activeSuggestion-1,0);
              renderSuggestions();
            }else if(e.key==="Enter"){
              if(items.length){
                e.preventDefault();
                var pick=items[activeSuggestion>=0?activeSuggestion:0];
                selectStudent(pick.getAttribute("data-student-id"),true);
              }
            }else if(e.key==="Escape"){
              hideSuggestions();
            }
          });
        }
        sel.addEventListener("change",function(){
          selectStudent(sel.value||null,false);
          var st=students.filter(function(x){return x.user_id===targetId;})[0];
          if(st&&searchInput) searchInput.value=st.full_name||"";
        });
        renderSubjects([]);
      });
    }else{
      ownStudentDetails().then(function(sd){
        targetClass=sd?sd.current_class:null;
        loadRegistered();
      });
    }
  });
}

/* ----- teacher subject assignment + score entry (migration 012) ----- */
function markSchemeOf(settings){
  settings=settings||{};
  return {
    ca:settings.ca_max!=null?Number(settings.ca_max):20,
    assignment:settings.assignment_max!=null?Number(settings.assignment_max):20,
    exam:settings.exam_max!=null?Number(settings.exam_max):60
  };
}

/* Fresh result page after assigning/unassigning a subject to a
   teacher, so success or failure is unmissable instead of a small
   note at the top of the Teachers page. Details are kept in
   sessionStorage so a refresh still shows them; a direct visit
   with no recent attempt shows the same page without invented
   details. */
function showTeacherAssignmentResult(details){
  try{ sessionStorage.setItem("qrc_last_teacher_assignment",JSON.stringify(details)); }catch(e){}
  go("portal/subject-assigned");
}
function pageSubjectAssigned(){
  var d=null;
  try{ d=JSON.parse(sessionStorage.getItem("qrc_last_teacher_assignment")||"null"); }catch(e){ d=null; }
  var status=(d&&d.status)||"success";
  var failed=status==="failed"||status==="unassign-failed";
  var titles={
    "success":"Subject Assigned Successful",
    "already":"Subject Already Assigned",
    "failed":"Subject Assignment Failed",
    "unassigned":"Subject Unassigned",
    "unassign-failed":"Subject Unassign Failed"
  };
  var texts={
    "success":"The subject(s) below have been assigned successfully. The teacher can now enter scores for them.",
    "already":"Those subject(s) were already assigned to this teacher for that class, so nothing was changed.",
    "failed":"The subject assignment was not saved. Please check the reason below, then go back to Teachers and try again.",
    "unassigned":"The subject below has been unassigned successfully. The teacher will no longer enter scores for it.",
    "unassign-failed":"The subject was not unassigned. Please check the reason below, then go back to Teachers and try again."
  };
  var subjects=(d&&Array.isArray(d.subjects))?d.subjects:[];
  var already=(d&&Array.isArray(d.alreadyAssigned))?d.alreadyAssigned:[];
  function row(label,value){
    return value?'<div class="receipt-success-row"><span>'+esc(label)+'</span><b>'+esc(value)+'</b></div>':"";
  }
  pagerReset("assigned-subjects-list"); pagerReset("already-subjects-list");
  function subjectList(heading,names,mark,key){
    if(!names.length) return "";
    return '<h3 class="sans subject-success-heading">'+esc(heading)+'</h3>'+
      '<ul class="subject-success-list">'+pagerSlice(key,names).map(function(name){
        return '<li><span class="subject-success-check'+(mark==="x"?" assignment-result-x":"")+
          '" aria-hidden="true">'+(mark==="x"?"&#10005;":"&#10003;")+'</span>'+esc(name)+'</li>';
      }).join("")+'</ul>'+pagerHtml(key,names.length);
  }
  function renderPage(){
  var details="";
  if(d){
    details='<div class="receipt-success-details">'+
      row("Teacher",d.teacherName)+
      row("Teacher email",d.teacherEmail)+
      row("Class",d.className||"All classes")+
      row(failed?"Subjects attempted":(status==="unassigned"?"Subjects unassigned":"Subjects assigned"),
          subjects.length?String(subjects.length):"")+
      '</div>'+
      (d.error?'<div class="msg err assignment-result-error" role="alert"><strong>Reason:</strong> '+esc(d.error)+'</div>':"")+
      subjectList(status==="unassigned"?"Unassigned Subject":
                  (failed?"Subjects Not Assigned":"Assigned Subjects"),
                  subjects,failed||status==="unassigned"?"x":"tick","assigned-subjects-list")+
      subjectList("Already Assigned (unchanged)",already,"tick","already-subjects-list");
  }else{
    details='<p class="receipt-success-text">You can see, assign and unassign teacher subjects any time '+
      'on the Teachers page.</p>';
  }
  var icon=failed
    ? '<div class="receipt-tick assignment-result-failed" aria-hidden="true"><svg viewBox="0 0 52 52" focusable="false">'+
      '<circle class="receipt-tick-circle" cx="26" cy="26" r="24" fill="none"/>'+
      '<path class="receipt-tick-check assignment-result-cross" fill="none" d="M17 17l18 18M35 17L17 35"/></svg></div>'
    : '<div class="receipt-tick" aria-hidden="true"><svg viewBox="0 0 52 52" focusable="false">'+
      '<circle class="receipt-tick-circle" cx="26" cy="26" r="24" fill="none"/>'+
      '<path class="receipt-tick-check" fill="none" d="M14 27l8 8 16-17"/></svg></div>';
  portalChrome("teachers",
    '<div class="receipt-success-wrap"><section class="card receipt-success-card" aria-live="polite">'+
    icon+
    '<h2 class="sans receipt-success-title">'+esc(titles[status]||titles.success)+'</h2>'+
    '<p class="receipt-success-text">'+esc(d?(texts[status]||texts.success):
      "Teacher subject assignments are managed on the Teachers page.")+'</p>'+
    details+
    '<div class="receipt-success-actions">'+
    '<a class="btn" href="#/portal/teachers">'+(failed?"Back to Teachers to Try Again":"Back to Teachers")+'</a>'+
    '<a class="btn alt" href="#/portal/dashboard">Go to Dashboard</a>'+
    '</div></section></div>');
  pagerBind(document,"assigned-subjects-list",renderPage);
  pagerBind(document,"already-subjects-list",renderPage);
  }
  renderPage();
}

function pageAdminTeachers(){
  portalChrome("teachers",
    '<h2 class="sans">Teachers</h2><div id="teachers-msg" aria-live="polite"></div>'+
    '<div class="card" style="margin-bottom:1rem"><h3>Assign Subjects to a Teacher</h3>'+
    '<label for="teacher-search">Search teacher</label>'+
    '<input id="teacher-search" type="search" placeholder="Name or email" autocomplete="off">'+
    '<label for="assign-teacher">Teacher</label>'+
    '<select id="assign-teacher"><option value="">Loading teachers...</option></select>'+
    '<p class="subject-pager-note" id="teacher-options-note"></p>'+
    '<label for="assign-class">Class (optional)</label>'+
    '<select id="assign-class">'+classOptions("","All classes")+'</select>'+
    '<p class="subject-pager-note" id="assign-selected-count"></p>'+
    '<div id="assign-subjects"></div>'+
    '<p style="margin-top:1rem"><button type="button" class="btn" id="assign-save">Assign Selected Subjects</button></p></div>'+
    '<div class="card"><h3>Current Subject Assignments</h3>'+
    '<label for="assignment-search">Search assignments</label>'+
    '<div class="assignment-search">'+
    '<input id="assignment-search" type="search" placeholder="Teacher name, email, subject or class" autocomplete="off">'+
    '<button type="button" class="btn" id="assignment-search-btn">Search</button>'+
    '<button type="button" class="btn alt" id="assignment-search-clear">Clear</button>'+
    '</div>'+
    '<p class="subject-pager-note" id="teacher-assignments-count" aria-live="polite"></p>'+
    '<div id="teacher-assignments">'+emptyBox("Loading...")+"</div></div>");
  var teachers=[], assignments=[], selectedTeacherId="", selectedAssignSubjects={}, assignmentQuery="";
  pagerReset("assign-subjects"); pagerReset("teacher-assignments");
  var teacherSel=document.getElementById("assign-teacher");
  function renderAssignSubjects(){
    var box=document.getElementById("assign-subjects"); if(!box) return;
    box.innerHTML='<div class="subject-grid">'+pagerSlice("assign-subjects",subjectNames()).map(function(sub){
      return '<label class="subject-check"><input type="checkbox" value="'+esc(sub)+'"'+
        (selectedAssignSubjects[sub]?" checked":"")+'> <span>'+esc(sub)+"</span></label>";
    }).join("")+"</div>"+pagerHtml("assign-subjects",subjectNames().length);
    var note=document.getElementById("assign-selected-count");
    if(note) note.textContent=Object.keys(selectedAssignSubjects).length+
      " subject(s) selected. Selections are kept when you move between pages.";
    Array.prototype.forEach.call(box.querySelectorAll('input[type="checkbox"]'),function(c){
      c.addEventListener("change",function(){
        if(c.checked) selectedAssignSubjects[c.value]=true;
        else delete selectedAssignSubjects[c.value];
        var n=document.getElementById("assign-selected-count");
        if(n) n.textContent=Object.keys(selectedAssignSubjects).length+
          " subject(s) selected. Selections are kept when you move between pages.";
      });
    });
    pagerBind(box,"assign-subjects",renderAssignSubjects);
  }
  renderAssignSubjects();
  loadSubjectNames().then(function(){
    if(document.getElementById("assign-subjects")) renderAssignSubjects();
  });
  function teacherLabel(t){
    return (t.full_name?t.full_name+" — ":"")+t.email;
  }
  function renderTeacherOptions(){
    var q=document.getElementById("teacher-search").value||"";
    var matched=teachers.filter(function(t){
      return searchMatch(q,[t.full_name,t.email]);});
    var shown=matched.slice(0,PAGE_SIZE);
    var selected=teachers.filter(function(t){return t.user_id===selectedTeacherId;})[0];
    if(selected&&shown.indexOf(selected)<0)
      shown=[selected].concat(shown.slice(0,PAGE_SIZE-1));
    teacherSel.innerHTML=shown.length
      ? shown.map(function(t){
          return '<option value="'+esc(t.user_id)+'">'+esc(teacherLabel(t))+"</option>";}).join("")
      : '<option value="">No teacher matches that search</option>';
    if(selectedTeacherId&&shown.some(function(t){return t.user_id===selectedTeacherId;}))
      teacherSel.value=selectedTeacherId;
    else selectedTeacherId=teacherSel.value||"";
    var note=document.getElementById("teacher-options-note");
    if(note) note.textContent=matched.length>PAGE_SIZE
      ? "Showing "+shown.length+" of "+matched.length+" teachers. Search by name or email to find the rest."
      : "";
  }
  teacherSel.addEventListener("change",function(){selectedTeacherId=teacherSel.value||"";});
  function filteredAssignments(){
    var byId={}; teachers.forEach(function(t){byId[t.user_id]=t;});
    if(!assignmentQuery) return assignments;
    return assignments.filter(function(a){
      var t=byId[a.teacher_user_id];
      return searchMatch(assignmentQuery,[t?t.full_name:"",t?t.email:"",
        a.subject_name,a.class_name||"All classes"]);
    });
  }
  function renderAssignments(){
    var box=document.getElementById("teacher-assignments"); if(!box) return;
    var count=document.getElementById("teacher-assignments-count");
    if(!assignments.length){
      if(count) count.textContent="";
      box.innerHTML=emptyBox("No subjects assigned to teachers yet."); return;
    }
    var filtered=filteredAssignments();
    if(count) count.textContent=assignmentQuery
      ? filtered.length+" assignment(s) found."
      : assignments.length+" assignment(s).";
    if(!filtered.length){
      box.innerHTML=emptyBox("No assignments match that search. Try a teacher name, email, subject or class.");
      return;
    }
    var byId={}; teachers.forEach(function(t){byId[t.user_id]=t;});
    box.innerHTML='<div class="tablewrap"><table><thead><tr><th>Teacher</th><th>Subject</th><th>Class</th><th></th></tr></thead><tbody>'+
      pagerSlice("teacher-assignments",filtered).map(function(a){
        var t=byId[a.teacher_user_id];
        return "<tr><td>"+esc(t?teacherLabel(t):"Teacher")+"</td><td><b>"+
          esc(a.subject_name)+"</b></td><td>"+esc(a.class_name||"All classes")+
          '</td><td><button type="button" class="btn small alt" data-unassign-assignment="'+
          esc(a.id)+'" data-teacher-name="'+esc(t&&t.full_name?t.full_name:"")+
          '" data-teacher-email="'+esc(t?t.email:"")+
          '" data-subject-name="'+esc(a.subject_name)+
          '" data-class-name="'+esc(a.class_name||"All classes")+
          '">Unassign</button></td></tr>';
      }).join("")+"</tbody></table></div>"+pagerHtml("teacher-assignments",filtered.length);
    pagerBind(box,"teacher-assignments",renderAssignments);
  }
  function loadAssignments(){
    return sb.from("teacher_subjects").select("*")
      .order("subject_name").limit(1000).then(function(r){
        var box=document.getElementById("teacher-assignments"); if(!box) return;
        if(r.error){
          box.innerHTML=setupMissing(r.error)
            ? emptyBox("Teacher subject assignment is being set up. Please try again after the school runs the latest update (migration 012).")
            : emptyBox("Assignments could not be loaded.");
          return;
        }
        assignments=r.data||[]; renderAssignments();
      });
  }
  document.getElementById("teacher-search").addEventListener("input",renderTeacherOptions);
  function applyAssignmentSearch(){
    assignmentQuery=document.getElementById("assignment-search").value||"";
    pagerReset("teacher-assignments");
    renderAssignments();
  }
  document.getElementById("assignment-search").addEventListener("input",applyAssignmentSearch);
  document.getElementById("assignment-search").addEventListener("keydown",function(e){
    if(e.key==="Enter"){e.preventDefault();applyAssignmentSearch();}
  });
  document.getElementById("assignment-search-btn").addEventListener("click",applyAssignmentSearch);
  document.getElementById("assignment-search-clear").addEventListener("click",function(){
    document.getElementById("assignment-search").value="";
    applyAssignmentSearch();
    document.getElementById("assignment-search").focus();
  });
  document.getElementById("teacher-assignments").addEventListener("click",function(e){
    var btn=e.target.closest?e.target.closest("[data-unassign-assignment]"):null;
    if(!btn) return;
    var details={
      teacherName:btn.getAttribute("data-teacher-name")||"",
      teacherEmail:btn.getAttribute("data-teacher-email")||"",
      className:btn.getAttribute("data-class-name")||"All classes",
      subjects:[btn.getAttribute("data-subject-name")||""]
    };
    var who=details.teacherName||details.teacherEmail||"this teacher";
    if(!confirm("Unassign "+details.subjects[0]+" from "+who+" ("+details.className+")? "+
      "The teacher will no longer enter scores for it.")) return;
    btn.disabled=true;
    /* .select() returns the deleted row, so an RLS-blocked delete
       (0 rows, no error) is reported as a failure, not success.
       Admin and Super Admin can unassign any assignment: the
       teacher_subjects_admin_write policy uses is_admin(), which
       covers both roles. */
    sb.from("teacher_subjects").delete()
      .eq("id",btn.getAttribute("data-unassign-assignment")).select().then(function(r){
        if(r.error){
          btn.disabled=false;
          details.status="unassign-failed";
          details.error=setupMissing(r.error)
            ? "Teacher subject assignment is not switched on yet. Run migration 012 in Supabase. ("+(r.error.message||"")+")"
            : (r.error.message||"The database rejected the unassign.");
          showTeacherAssignmentResult(details);
          return;
        }
        if(!r.data||!r.data.length){
          btn.disabled=false;
          details.status="unassign-failed";
          details.error="No assignment was deleted. It may already have been unassigned, or your account does not have permission to unassign it.";
          showTeacherAssignmentResult(details);
          return;
        }
        details.status="unassigned";
        showTeacherAssignmentResult(details);
      },function(err){
        btn.disabled=false;
        details.status="unassign-failed";
        details.error=(err&&err.message)||"Something went wrong while unassigning the subject.";
        showTeacherAssignmentResult(details);
      });
  });
  document.getElementById("assign-save").addEventListener("click",function(){
    var btn=this, teacherId=teacherSel.value, className=val("assign-class")||null;
    var teacher=teachers.filter(function(t){return t.user_id===teacherId;})[0]||null;
    var checked=Object.keys(selectedAssignSubjects);
    var details={
      teacherName:teacher?(teacher.full_name||""):"",
      teacherEmail:teacher?(teacher.email||""):"",
      className:className||"All classes",
      subjects:checked
    };
    function fail(message){
      btn.disabled=false;
      details.status="failed"; details.error=message;
      showTeacherAssignmentResult(details);
    }
    if(!teacherId){fail("No teacher was selected. Select a teacher first, then tick the subject(s) to assign.");return;}
    if(!checked.length){fail("No subject was ticked. Tick at least one subject to assign to "+
      (details.teacherName||details.teacherEmail||"the teacher")+".");return;}
    var existing={};
    assignments.forEach(function(a){
      if(a.teacher_user_id===teacherId&&(a.class_name||null)===className)
        existing[a.subject_name.toLowerCase()]=true;
    });
    var toAdd=checked.filter(function(sub){return !existing[sub.toLowerCase()];});
    var alreadyAssigned=checked.filter(function(sub){return existing[sub.toLowerCase()];});
    if(!toAdd.length){
      details.status="already"; details.subjects=checked;
      showTeacherAssignmentResult(details);
      return;
    }
    btn.disabled=true;
    sb.from("subjects").select("id,name").in("name",toAdd).then(function(r){
      if(r.error) throw r.error;
      var ids={}; (r.data||[]).forEach(function(row){ids[row.name.toLowerCase()]=row.id;});
      return sb.from("teacher_subjects").insert(toAdd.map(function(sub){
        return {teacher_user_id:teacherId,subject_id:ids[sub.toLowerCase()]||null,
          subject_name:sub,class_name:className,assigned_by:state.user.id};
      })).select();
    }).then(function(r){
      if(r.error){
        fail(setupMissing(r.error)
          ? "Teacher subject assignment is not switched on yet. Run migration 012 in Supabase. ("+(r.error.message||"")+")"
          : (r.error.message||"The database rejected the assignment."));
        return;
      }
      if(!r.data||!r.data.length){
        fail("No assignment was saved. Your account may not have permission to assign subjects.");
        return;
      }
      details.status="success"; details.subjects=toAdd;
      details.alreadyAssigned=alreadyAssigned;
      showTeacherAssignmentResult(details);
    },function(err){
      fail(setupMissing(err)
        ? "Teacher subject assignment is not switched on yet. Run migration 012 in Supabase. ("+((err&&err.message)||"")+")"
        : ((err&&err.message)||"Something went wrong while assigning the subject(s)."));
    });
  });
  sb.rpc("list_teachers_for_assignment").then(function(r){
    if(r.error){
      teacherSel.innerHTML='<option value="">Teachers could not be loaded</option>';
      dashMsg("teachers-msg",setupMissing(r.error)
        ? "Teacher subject assignment is not switched on yet. Run migration 012 in Supabase."
        : "Teachers could not be loaded. "+(r.error.message||""));
    }else{
      /* Only pure teacher accounts belong here. Migration 013 already
         filters in the database and returns each account's roles;
         double-check here so a student/parent/admin/super_admin
         account that also holds a teacher role never shows. */
      teachers=(r.data||[]).filter(function(t){
        if(t.user_id===state.user.id&&isAdmin()) return false;
        if(!t.roles||!t.roles.length) return true;
        return t.roles.indexOf("teacher")>=0&&
          !t.roles.some(function(role){
            return ["student","parent","admin","super_admin"].indexOf(role)>=0;});
      });
      if(!teachers.length)
        teacherSel.innerHTML='<option value="">No teacher accounts yet</option>';
      else renderTeacherOptions();
    }
    loadAssignments();
  });
}

/* ----- Classes and Subjects (migration 018) -----
   Admin and Super Admin create/edit/delete classes, subjects and
   sessions/terms here. Active subjects saved here are what Subject
   Registration, teacher assignment and Enter Scores list (with the
   built-in list as fallback before migration 018 is run). */
function pageClassesSubjects(){
  var categories=["Science","Arts","Commercial","General"];
  portalChrome("classes",
    '<h2 class="sans">Classes and Subjects</h2><div id="cs-msg" aria-live="polite"></div>'+
    '<div id="cs-summary"></div>'+

    '<div class="card" style="margin-bottom:1rem"><h3 id="class-form-title">Add a Class</h3>'+
    '<form id="class-form"><div class="dash-grid">'+
    '<label>Class name<input id="cl-name" maxlength="60" placeholder="e.g. JSS 1A or SS 2 Science"></label>'+
    '<label>Level<select id="cl-level">'+classOptions("JSS 1")+'</select></label>'+
    '<label>Arm / section (optional)<input id="cl-arm" maxlength="30" placeholder="e.g. A, B, Science"></label>'+
    '<label>Class teacher (optional)<select id="cl-teacher"><option value="">No class teacher</option></select></label>'+
    '<label>Capacity (optional)<input id="cl-capacity" type="number" min="1" max="500" inputmode="numeric" placeholder="e.g. 40"></label>'+
    '<label>Status<select id="cl-active"><option value="true">Active</option><option value="false">Inactive</option></select></label>'+
    '</div><p class="cs-actions"><button class="btn" type="submit" id="cl-save">Add Class</button>'+
    '<button class="btn alt" type="button" id="cl-cancel" style="display:none">Cancel Edit</button></p></form>'+
    '<label for="class-search">Search classes</label>'+
    '<input id="class-search" type="search" placeholder="Name, level, arm or teacher" autocomplete="off">'+
    '<div id="classes-list">'+emptyBox("Loading classes...")+"</div></div>"+

    '<div class="card" style="margin-bottom:1rem"><h3 id="subject-form-title">Add a Subject</h3>'+
    '<form id="subject-form"><div class="dash-grid">'+
    '<label>Subject name<input id="su-name" required maxlength="100" placeholder="e.g. Biology"></label>'+
    '<label>Code (optional)<input id="su-code" maxlength="20" placeholder="e.g. BIO"></label>'+
    '<label>Category<select id="su-category">'+categories.map(function(c){
      return "<option>"+esc(c)+"</option>";}).join("")+'</select></label>'+
    '<label>Status<select id="su-active"><option value="true">Active</option><option value="false">Inactive</option></select></label>'+
    '</div><p class="sans" style="margin:.8rem 0 .2rem"><b>Applicable classes</b> '+
    '<span class="cs-note">(leave all unticked for every class)</span></p>'+
    '<div class="subject-grid cs-class-checks">'+DASH_CLASSES.map(function(c){
      return '<label class="subject-check"><input type="checkbox" value="'+esc(c)+'"> <span>'+esc(c)+"</span></label>";
    }).join("")+"</div>"+
    '<p class="cs-actions"><button class="btn" type="submit" id="su-save">Add Subject</button>'+
    '<button class="btn alt" type="button" id="su-cancel" style="display:none">Cancel Edit</button></p></form>'+
    '<label for="subject-search">Search subjects</label>'+
    '<input id="subject-search" type="search" placeholder="Name, code or category" autocomplete="off">'+
    '<div id="subjects-list">'+emptyBox("Loading subjects...")+"</div></div>"+

    '<div class="card" style="margin-bottom:1rem"><h3 id="session-form-title">Add a Session</h3>'+
    '<form id="session-form"><div class="dash-grid">'+
    '<label>Session<input id="se-name" required maxlength="20" placeholder="e.g. 2026/2027"></label>'+
    '<label>Current session<select id="se-current"><option value="false">No</option><option value="true">Yes, this is the current session</option></select></label>'+
    '<label>Starts (optional)<input id="se-starts" type="date"></label>'+
    '<label>Ends (optional)<input id="se-ends" type="date"></label>'+
    '</div><p class="cs-actions"><button class="btn" type="submit" id="se-save">Save Session</button>'+
    '<button class="btn alt" type="button" id="se-cancel" style="display:none">Cancel Edit</button></p></form>'+
    '<label for="session-search">Search sessions</label>'+
    '<input id="session-search" type="search" placeholder="e.g. 2026/2027" autocomplete="off">'+
    '<div id="sessions-list">'+emptyBox("Loading sessions...")+"</div></div>"+

    '<div class="card"><h3 id="term-form-title">Add a Term</h3>'+
    '<form id="term-form"><div class="dash-grid">'+
    '<label>Session<select id="te-session"><option value="">Loading sessions...</option></select></label>'+
    '<label>Term<select id="te-name">'+termOptions("First Term")+'</select></label>'+
    '<label>Starts (optional)<input id="te-starts" type="date"></label>'+
    '<label>Ends (optional)<input id="te-ends" type="date"></label>'+
    '<label>Results published<select id="te-published"><option value="false">No</option><option value="true">Yes</option></select></label>'+
    '<label>Results locked<select id="te-locked"><option value="false">No</option><option value="true">Yes</option></select></label>'+
    '</div><p class="cs-actions"><button class="btn" type="submit" id="te-save">Save Term</button>'+
    '<button class="btn alt" type="button" id="te-cancel" style="display:none">Cancel Edit</button></p></form>'+
    '<label for="term-search">Search terms</label>'+
    '<input id="term-search" type="search" placeholder="Session or term" autocomplete="off">'+
    '<div id="terms-list">'+emptyBox("Loading terms...")+"</div></div>");

  var classes=[], subjects=[], sessions=[], terms=[], teachers=[], settings={};
  var editingClass=null, editingSubject=null, editingSession=null, editingTerm=null;
  ["cs-classes","cs-subjects","cs-sessions","cs-terms"].forEach(pagerReset);

  function teacherLabel(t){return (t.full_name?t.full_name+" — ":"")+t.email;}
  function teacherName(id){
    var t=teachers.filter(function(x){return x.user_id===id;})[0];
    return t?teacherLabel(t):"";
  }
  function sessionName(id){
    var s=sessions.filter(function(x){return x.id===id;})[0];
    return s?s.name:"";
  }
  function fail(action,error){
    dashMsg("cs-msg",setupMissing(error)
      ? "Classes and Subjects is not switched on yet. Run migration 018 in Supabase, then try again. ("+(error.message||"")+")"
      : "Could not "+action+". "+((error&&error.message)||"Please try again."));
  }
  function renderSummary(){
    var el=document.getElementById("cs-summary"); if(!el) return;
    var current=sessions.filter(function(s){return s.is_current;})[0];
    el.innerHTML='<div class="dash-grid cs-summary">'+
      '<div class="card"><h3>'+classes.length+'</h3><p class="sans">Classes ('+
        classes.filter(function(c){return c.is_active!==false;}).length+' active)</p></div>'+
      '<div class="card"><h3>'+subjects.length+'</h3><p class="sans">Subjects ('+
        subjects.filter(function(s){return s.is_active!==false;}).length+' active)</p></div>'+
      '<div class="card"><h3>'+esc(current?current.name:(settings.current_session||"—"))+
        '</h3><p class="sans">Current session'+
        (settings.current_term?" &middot; "+esc(settings.current_term):"")+"</p></div>"+
      '<div class="card"><h3>'+sessions.length+' / '+terms.length+
        '</h3><p class="sans">Sessions / terms</p></div></div>';
  }
  function actionButtons(kind,id,active){
    return '<button type="button" class="btn small alt" data-cs-edit="'+kind+
      '" data-id="'+esc(id)+'">Edit</button> '+
      '<button type="button" class="btn small alt" data-cs-toggle="'+kind+
      '" data-id="'+esc(id)+'">'+(active?"Deactivate":"Activate")+"</button> "+
      '<button type="button" class="btn small alt" data-cs-delete="'+kind+
      '" data-id="'+esc(id)+'">Delete</button>';
  }
  function renderClasses(){
    var el=document.getElementById("classes-list"); if(!el) return;
    var q=val("class-search");
    var shown=classes.filter(function(c){
      return searchMatch(q,[c.name,c.level,c.arm,teacherName(c.class_teacher_id),
        c.is_active===false?"Inactive":"Active"]);});
    if(!shown.length){
      el.innerHTML=emptyBox(classes.length
        ? "No class matches that search."
        : "No classes yet. Add the first class above, for example JSS 1A.");
      return;
    }
    el.innerHTML='<div class="tablewrap"><table><thead><tr><th>Class</th><th>Level</th>'+
      '<th>Arm</th><th>Class Teacher</th><th>Capacity</th><th>Status</th><th></th></tr></thead><tbody>'+
      pagerSlice("cs-classes",shown).map(function(c){
        return "<tr><td><b>"+esc(c.name)+"</b></td><td>"+esc(c.level||"")+"</td><td>"+
          esc(c.arm||"—")+"</td><td>"+esc(teacherName(c.class_teacher_id)||"—")+"</td><td>"+
          esc(c.capacity==null?"—":c.capacity)+"</td><td>"+
          (c.is_active===false?'<span class="tag">Inactive</span>':'<span class="tag rose">Active</span>')+
          "</td><td>"+actionButtons("class",c.id,c.is_active!==false)+"</td></tr>";
      }).join("")+"</tbody></table></div>"+pagerHtml("cs-classes",shown.length);
    pagerBind(el,"cs-classes",renderClasses);
  }
  function renderSubjects(){
    var el=document.getElementById("subjects-list"); if(!el) return;
    var q=val("subject-search");
    var shown=subjects.filter(function(s){
      return searchMatch(q,[s.name,s.code,s.category,
        (s.applicable_classes||[]).join(" "),
        s.is_active===false?"Inactive":"Active"]);});
    if(!shown.length){
      el.innerHTML=emptyBox(subjects.length
        ? "No subject matches that search."
        : "No subjects yet. Add the first subject above.");
      return;
    }
    el.innerHTML='<div class="tablewrap"><table><thead><tr><th>Subject</th><th>Code</th>'+
      '<th>Category</th><th>Applicable Classes</th><th>Status</th><th></th></tr></thead><tbody>'+
      pagerSlice("cs-subjects",shown).map(function(s){
        var app=(s.applicable_classes&&s.applicable_classes.length)
          ? s.applicable_classes.join(", ") : "All classes";
        return "<tr><td><b>"+esc(s.name)+"</b></td><td>"+esc(s.code||"—")+"</td><td>"+
          esc(s.category||"General")+"</td><td>"+esc(app)+"</td><td>"+
          (s.is_active===false?'<span class="tag">Inactive</span>':'<span class="tag rose">Active</span>')+
          "</td><td>"+actionButtons("subject",s.id,s.is_active!==false)+"</td></tr>";
      }).join("")+"</tbody></table></div>"+pagerHtml("cs-subjects",shown.length);
    pagerBind(el,"cs-subjects",renderSubjects);
  }
  function renderSessions(){
    var el=document.getElementById("sessions-list"); if(!el) return;
    var q=val("session-search");
    var shown=sessions.filter(function(s){
      return searchMatch(q,[s.name,s.starts_on,s.ends_on,
        s.is_current?"Current":""]);});
    var sel=document.getElementById("te-session");
    if(sel){
      var keep=sel.value;
      sel.innerHTML=sessions.length
        ? sessions.map(function(s){
            return '<option value="'+esc(s.id)+'">'+esc(s.name)+
              (s.is_current?" (current)":"")+"</option>";}).join("")
        : '<option value="">Add a session first</option>';
      if(keep&&sessions.some(function(s){return s.id===keep;})) sel.value=keep;
    }
    if(!shown.length){
      el.innerHTML=emptyBox(sessions.length
        ? "No session matches that search."
        : "No sessions yet. Add a session above, for example 2026/2027.");
      return;
    }
    el.innerHTML='<div class="tablewrap"><table><thead><tr><th>Session</th><th>Starts</th>'+
      '<th>Ends</th><th>Status</th><th></th></tr></thead><tbody>'+
      pagerSlice("cs-sessions",shown).map(function(s){
        return "<tr><td><b>"+esc(s.name)+"</b></td><td>"+esc(s.starts_on||"—")+"</td><td>"+
          esc(s.ends_on||"—")+"</td><td>"+
          (s.is_current?'<span class="tag rose">Current</span>':'<span class="tag">Past / upcoming</span>')+
          '</td><td><button type="button" class="btn small alt" data-cs-edit="session" data-id="'+
          esc(s.id)+'">Edit</button> '+
          (s.is_current?"":'<button type="button" class="btn small alt" data-cs-current="'+
            esc(s.id)+'">Make Current</button> ')+
          '<button type="button" class="btn small alt" data-cs-delete="session" data-id="'+
          esc(s.id)+'">Delete</button></td></tr>';
      }).join("")+"</tbody></table></div>"+pagerHtml("cs-sessions",shown.length);
    pagerBind(el,"cs-sessions",renderSessions);
  }
  function renderTerms(){
    var el=document.getElementById("terms-list"); if(!el) return;
    var q=val("term-search");
    var shown=terms.filter(function(t){
      return searchMatch(q,[sessionName(t.session_id),t.name]);});
    if(!shown.length){
      el.innerHTML=emptyBox(terms.length
        ? "No term matches that search."
        : "No terms yet. Add First, Second and Third Term for the session above.");
      return;
    }
    el.innerHTML='<div class="tablewrap"><table><thead><tr><th>Session</th><th>Term</th>'+
      '<th>Starts</th><th>Ends</th><th>Results</th><th></th></tr></thead><tbody>'+
      pagerSlice("cs-terms",shown).map(function(t){
        return "<tr><td>"+esc(sessionName(t.session_id))+"</td><td><b>"+esc(t.name)+
          "</b></td><td>"+esc(t.starts_on||"—")+"</td><td>"+esc(t.ends_on||"—")+"</td><td>"+
          (t.results_locked?'<span class="tag">Locked</span> '
            :t.results_published?'<span class="tag rose">Published</span> '
            :'<span class="tag">Not published</span> ')+
          '</td><td><button type="button" class="btn small alt" data-cs-edit="term" data-id="'+
          esc(t.id)+'">Edit</button> '+
          '<button type="button" class="btn small alt" data-cs-delete="term" data-id="'+
          esc(t.id)+'">Delete</button></td></tr>';
      }).join("")+"</tbody></table></div>"+pagerHtml("cs-terms",shown.length);
    pagerBind(el,"cs-terms",renderTerms);
  }
  function renderAll(){
    renderSummary(); renderClasses(); renderSubjects();
    renderSessions(); renderTerms();
  }
  function loadAll(){
    return Promise.all([
      sb.from("classes").select("*").order("level").order("name").limit(1000),
      sb.from("subjects").select("*").order("name").limit(1000),
      sb.from("academic_sessions").select("*").order("name",{ascending:false}).limit(1000),
      sb.from("terms").select("*").order("name").limit(1000),
      sb.rpc("list_teachers_for_assignment"),
      dashSettings()
    ]).then(function(r){
      if(r[0].error) fail("load classes",r[0].error); else classes=r[0].data||[];
      if(r[1].error) fail("load subjects",r[1].error); else subjects=r[1].data||[];
      if(r[2].error) fail("load sessions",r[2].error); else sessions=r[2].data||[];
      if(r[3].error) fail("load terms",r[3].error); else terms=r[3].data||[];
      teachers=(r[4].error?[]:r[4].data)||[];
      settings=r[5]||{};
      var sel=document.getElementById("cl-teacher");
      if(sel){
        var keep=sel.value;
        sel.innerHTML='<option value="">No class teacher</option>'+teachers.map(function(t){
          return '<option value="'+esc(t.user_id)+'">'+esc(teacherLabel(t))+"</option>";
        }).join("");
        if(keep) sel.value=keep;
      }
      /* Keep the shared subject list in step with this page. */
      DB_SUBJECT_NAMES=subjects.filter(function(s){return s.is_active!==false;})
        .map(function(s){return s.name;});
      if(!DB_SUBJECT_NAMES.length) DB_SUBJECT_NAMES=null;
      renderAll();
    });
  }
  function resetClassForm(){
    editingClass=null;
    document.getElementById("class-form").reset();
    document.getElementById("class-form-title").textContent="Add a Class";
    document.getElementById("cl-save").textContent="Add Class";
    document.getElementById("cl-cancel").style.display="none";
  }
  function resetSubjectForm(){
    editingSubject=null;
    document.getElementById("subject-form").reset();
    document.getElementById("subject-form-title").textContent="Add a Subject";
    document.getElementById("su-save").textContent="Add Subject";
    document.getElementById("su-cancel").style.display="none";
  }
  function resetSessionForm(){
    editingSession=null;
    document.getElementById("session-form").reset();
    document.getElementById("session-form-title").textContent="Add a Session";
    document.getElementById("se-save").textContent="Save Session";
    document.getElementById("se-cancel").style.display="none";
  }
  function resetTermForm(){
    editingTerm=null;
    document.getElementById("term-form").reset();
    document.getElementById("term-form-title").textContent="Add a Term";
    document.getElementById("te-save").textContent="Save Term";
    document.getElementById("te-cancel").style.display="none";
    renderSessions();
  }
  function saveRow(table,payload,id){
    var q=id?sb.from(table).update(payload).eq("id",id).select()
             :sb.from(table).insert(payload).select();
    return q.then(function(r){
      if(r.error) throw r.error;
      if(!r.data||!r.data.length)
        throw new Error("Nothing was saved. Only Admin and Super Admin can manage this.");
      return r.data[0];
    });
  }
  function deleteRow(table,id,label){
    if(!confirm("Delete "+label+"? This cannot be undone. "+
      "If records already use it, deactivate it instead.")) return;
    sb.from(table).delete().eq("id",id).select().then(function(r){
      if(r.error){
        dashMsg("cs-msg","Could not delete "+label+". It may already be in use, "+
          "so deactivate it instead. ("+(r.error.message||"")+")");
        return;
      }
      if(!r.data||!r.data.length){
        dashMsg("cs-msg","Could not delete "+label+
          ". Only Admin and Super Admin can delete this.");
        return;
      }
      dashMsg("cs-msg",label+" deleted.",true);
      loadAll();
    });
  }
  function setCurrentSession(row){
    return sb.from("academic_sessions").update({is_current:false})
      .neq("id",row.id).then(function(r){
        if(r.error) throw r.error;
        return sb.from("academic_sessions").update({is_current:true})
          .eq("id",row.id).select();
      }).then(function(r){
        if(r.error) throw r.error;
        settings.current_session=row.name;
        return sb.from("school_settings")
          .update({current_session:row.name}).eq("id",1);
      });
  }

  document.getElementById("class-form").addEventListener("submit",function(e){
    e.preventDefault();
    var level=val("cl-level"), arm=val("cl-arm");
    var name=val("cl-name")||(level+(arm?" "+arm:""));
    var capacity=val("cl-capacity");
    if(capacity&&(!/^\d+$/.test(capacity)||Number(capacity)<1)){
      dashMsg("cs-msg","Capacity must be a whole number above zero, or leave it blank.");
      return;
    }
    var btn=document.getElementById("cl-save"); btn.disabled=true;
    saveRow("classes",{
      name:name, level:level, arm:arm||null,
      class_teacher_id:val("cl-teacher")||null,
      capacity:capacity?Number(capacity):null,
      is_active:val("cl-active")==="true",
      updated_at:new Date().toISOString()
    },editingClass).then(function(){
      btn.disabled=false;
      dashMsg("cs-msg","Class "+name+" saved.",true);
      resetClassForm(); loadAll();
    },function(err){btn.disabled=false; fail("save the class",err);});
  });
  document.getElementById("subject-form").addEventListener("submit",function(e){
    e.preventDefault();
    var name=val("su-name");
    if(!name){dashMsg("cs-msg","Enter the subject name.");return;}
    var applicable=Array.prototype.slice.call(
      document.querySelectorAll(".cs-class-checks input:checked"))
      .map(function(c){return c.value;});
    var btn=document.getElementById("su-save"); btn.disabled=true;
    saveRow("subjects",{
      name:name, code:val("su-code")?val("su-code").toUpperCase():null,
      category:val("su-category"), applicable_classes:applicable,
      is_active:val("su-active")==="true",
      updated_at:new Date().toISOString()
    },editingSubject).then(function(){
      btn.disabled=false;
      dashMsg("cs-msg","Subject "+name+" saved. Active subjects now appear in "+
        "Subject Registration, teacher assignment and Enter Scores.",true);
      resetSubjectForm(); loadAll();
    },function(err){btn.disabled=false; fail("save the subject",err);});
  });
  document.getElementById("session-form").addEventListener("submit",function(e){
    e.preventDefault();
    var name=val("se-name").replace("-", "/");
    if(!/^\d{4}\/\d{4}$/.test(name)){
      dashMsg("cs-msg","Enter the session like 2026/2027.");
      return;
    }
    var makeCurrent=val("se-current")==="true";
    var btn=document.getElementById("se-save"); btn.disabled=true;
    saveRow("academic_sessions",{
      name:name, starts_on:val("se-starts")||null, ends_on:val("se-ends")||null,
      is_current:false, updated_at:new Date().toISOString()
    },editingSession).then(function(row){
      return makeCurrent?setCurrentSession(row):row;
    }).then(function(){
      btn.disabled=false;
      dashMsg("cs-msg","Session "+name+" saved."+
        (makeCurrent?" It is now the current session everywhere.":""),true);
      resetSessionForm(); loadAll();
    },function(err){btn.disabled=false; fail("save the session",err);});
  });
  document.getElementById("term-form").addEventListener("submit",function(e){
    e.preventDefault();
    if(!val("te-session")){
      dashMsg("cs-msg","Add a session first, then add its terms.");
      return;
    }
    var btn=document.getElementById("te-save"); btn.disabled=true;
    saveRow("terms",{
      session_id:val("te-session"), name:val("te-name"),
      starts_on:val("te-starts")||null, ends_on:val("te-ends")||null,
      results_published:val("te-published")==="true",
      results_locked:val("te-locked")==="true",
      updated_at:new Date().toISOString()
    },editingTerm).then(function(){
      btn.disabled=false;
      dashMsg("cs-msg",val("te-name")+" saved for "+sessionName(val("te-session"))+".",true);
      resetTermForm(); loadAll();
    },function(err){btn.disabled=false; fail("save the term",err);});
  });
  document.getElementById("cl-cancel").addEventListener("click",resetClassForm);
  document.getElementById("su-cancel").addEventListener("click",resetSubjectForm);
  document.getElementById("se-cancel").addEventListener("click",resetSessionForm);
  document.getElementById("te-cancel").addEventListener("click",resetTermForm);
  [["class-search","cs-classes",renderClasses],
   ["subject-search","cs-subjects",renderSubjects],
   ["session-search","cs-sessions",renderSessions],
   ["term-search","cs-terms",renderTerms]].forEach(function(x){
    document.getElementById(x[0]).addEventListener("input",function(){
      pagerReset(x[1]); x[2]();
    });
  });
  ["classes-list","subjects-list","sessions-list","terms-list"].forEach(function(listId){
  document.getElementById(listId).addEventListener("click",function(e){
    var edit=e.target.closest?e.target.closest("[data-cs-edit]"):null;
    var toggle=e.target.closest?e.target.closest("[data-cs-toggle]"):null;
    var del=e.target.closest?e.target.closest("[data-cs-delete]"):null;
    var current=e.target.closest?e.target.closest("[data-cs-current]"):null;
    if(current){
      var row=sessions.filter(function(s){
        return s.id===current.getAttribute("data-cs-current");})[0];
      if(!row) return;
      if(!confirm("Make "+row.name+" the current session? "+
        "Dashboards will default to it.")) return;
      setCurrentSession(row).then(function(){
        dashMsg("cs-msg",row.name+" is now the current session.",true);
        loadAll();
      },function(err){fail("set the current session",err);});
      return;
    }
    if(toggle){
      var kind=toggle.getAttribute("data-cs-toggle"), id=toggle.getAttribute("data-id");
      var list=kind==="class"?classes:subjects;
      var item=list.filter(function(x){return x.id===id;})[0];
      if(!item) return;
      toggle.disabled=true;
      saveRow(kind==="class"?"classes":"subjects",
        {is_active:item.is_active===false,updated_at:new Date().toISOString()},id)
        .then(function(){
          dashMsg("cs-msg",item.name+(item.is_active===false
            ?" is active again.":" is now inactive and hidden from new selections."),true);
          loadAll();
        },function(err){toggle.disabled=false; fail("update "+item.name,err);});
      return;
    }
    if(del){
      var dkind=del.getAttribute("data-cs-delete"), did=del.getAttribute("data-id");
      var dlist={class:classes,subject:subjects,session:sessions,term:terms}[dkind]||[];
      var ditem=dlist.filter(function(x){return x.id===did;})[0];
      if(!ditem) return;
      var label=dkind==="term"
        ? ditem.name+" ("+sessionName(ditem.session_id)+")"
        : ditem.name;
      deleteRow({class:"classes",subject:"subjects",
        session:"academic_sessions",term:"terms"}[dkind],did,label);
      return;
    }
    if(!edit) return;
    var ekind=edit.getAttribute("data-cs-edit"), eid=edit.getAttribute("data-id");
    if(ekind==="class"){
      var c=classes.filter(function(x){return x.id===eid;})[0]; if(!c) return;
      editingClass=c.id;
      document.getElementById("cl-name").value=c.name||"";
      document.getElementById("cl-level").value=
        DASH_CLASSES.indexOf(c.level)>=0?c.level:"JSS 1";
      document.getElementById("cl-arm").value=c.arm||"";
      document.getElementById("cl-teacher").value=c.class_teacher_id||"";
      document.getElementById("cl-capacity").value=c.capacity==null?"":c.capacity;
      document.getElementById("cl-active").value=String(c.is_active!==false);
      document.getElementById("class-form-title").textContent="Edit Class: "+c.name;
      document.getElementById("cl-save").textContent="Save Changes";
      document.getElementById("cl-cancel").style.display="";
      document.getElementById("class-form").scrollIntoView({behavior:"smooth"});
    }else if(ekind==="subject"){
      var s=subjects.filter(function(x){return x.id===eid;})[0]; if(!s) return;
      editingSubject=s.id;
      document.getElementById("su-name").value=s.name||"";
      document.getElementById("su-code").value=s.code||"";
      document.getElementById("su-category").value=
        categories.indexOf(s.category)>=0?s.category:"General";
      document.getElementById("su-active").value=String(s.is_active!==false);
      Array.prototype.forEach.call(
        document.querySelectorAll(".cs-class-checks input"),function(box){
          box.checked=(s.applicable_classes||[]).indexOf(box.value)>=0;
        });
      document.getElementById("subject-form-title").textContent="Edit Subject: "+s.name;
      document.getElementById("su-save").textContent="Save Changes";
      document.getElementById("su-cancel").style.display="";
      document.getElementById("subject-form").scrollIntoView({behavior:"smooth"});
    }else if(ekind==="session"){
      var se=sessions.filter(function(x){return x.id===eid;})[0]; if(!se) return;
      editingSession=se.id;
      document.getElementById("se-name").value=se.name||"";
      document.getElementById("se-current").value=String(!!se.is_current);
      document.getElementById("se-starts").value=se.starts_on||"";
      document.getElementById("se-ends").value=se.ends_on||"";
      document.getElementById("session-form-title").textContent="Edit Session: "+se.name;
      document.getElementById("se-save").textContent="Save Changes";
      document.getElementById("se-cancel").style.display="";
      document.getElementById("session-form").scrollIntoView({behavior:"smooth"});
    }else if(ekind==="term"){
      var t=terms.filter(function(x){return x.id===eid;})[0]; if(!t) return;
      editingTerm=t.id;
      document.getElementById("te-session").value=t.session_id||"";
      document.getElementById("te-name").value=t.name||"First Term";
      document.getElementById("te-starts").value=t.starts_on||"";
      document.getElementById("te-ends").value=t.ends_on||"";
      document.getElementById("te-published").value=String(!!t.results_published);
      document.getElementById("te-locked").value=String(!!t.results_locked);
      document.getElementById("term-form-title").textContent=
        "Edit Term: "+t.name+" ("+sessionName(t.session_id)+")";
      document.getElementById("te-save").textContent="Save Changes";
      document.getElementById("te-cancel").style.display="";
      document.getElementById("term-form").scrollIntoView({behavior:"smooth"});
    }
  });
  });
  loadAll();
}

function pageMyClasses(){
  portalChrome("my-classes",
    '<h2 class="sans">My Classes</h2><p class="sans">Subjects assigned to you by Admin or Super Admin. You can enter scores for these subjects.</p>'+
    '<div id="my-classes-box">'+emptyBox("Loading...")+"</div>");
  var rows=[];
  pagerReset("my-classes");
  function renderMyClasses(){
    var box=document.getElementById("my-classes-box"); if(!box) return;
    if(!rows.length){
      box.innerHTML=emptyBox("No subjects assigned yet. Ask Admin or Super Admin to assign your subjects under Teachers.");
      return;
    }
    box.innerHTML='<div class="grid">'+pagerSlice("my-classes",rows).map(function(a){
      return '<div class="card"><h3>'+esc(a.subject_name)+'</h3><p class="sans">'+
        esc(a.class_name||"All classes")+'</p><p><a class="btn small" href="#/portal/scores">Enter Scores</a></p></div>';
    }).join("")+"</div>"+pagerHtml("my-classes",rows.length);
    pagerBind(box,"my-classes",renderMyClasses);
  }
  sb.from("teacher_subjects").select("*").eq("teacher_user_id",state.user.id)
    .order("subject_name").limit(1000).then(function(r){
      var box=document.getElementById("my-classes-box"); if(!box) return;
      if(r.error){
        box.innerHTML=setupMissing(r.error)
          ? emptyBox("Subject assignments are being set up. Please try again after the school runs the latest update (migration 012).")
          : emptyBox("Your assignments could not be loaded.");
        return;
      }
      rows=r.data||[]; renderMyClasses();
    });
}


/* Fresh result page after Submit Scores, so success or failure is
   unmissable instead of a small note at the top of Enter Scores.
   Details are kept in sessionStorage so a refresh still shows them. */
function showScoresResult(details){
  try{ sessionStorage.setItem("qrc_last_scores_submission",JSON.stringify(details)); }catch(e){}
  go("portal/scores-submitted");
}
function pageScoresSubmitted(){
  var d=null;
  try{ d=JSON.parse(sessionStorage.getItem("qrc_last_scores_submission")||"null"); }catch(e){ d=null; }
  var failed=!!(d&&d.status==="failed");
  var rows=(d&&Array.isArray(d.students))?d.students:[];
  pagerReset("scores-submitted-list");
  function row(label,value){
    return value?'<div class="receipt-success-row"><span>'+esc(label)+'</span><b>'+esc(value)+'</b></div>':"";
  }
  function renderPage(){
  var details="";
  if(d){
    details='<div class="receipt-success-details">'+
      row("Subject",d.subject)+
      row("Class",d.className||"All classes")+
      row("Session / Term",[d.session,d.term].filter(Boolean).join(" \u00b7 "))+
      row(failed?"Students attempted":"Students submitted",rows.length?String(rows.length):"")+
      row("Edited scores",d.editedCount?String(d.editedCount):"")+
      row("Incomplete rows not submitted",d.incomplete?String(d.incomplete):"")+
      '</div>'+
      (d.error?'<div class="msg err assignment-result-error" role="alert"><strong>Reason:</strong> '+esc(d.error)+'</div>':"")+
      (rows.length
        ? '<h3 class="sans subject-success-heading">'+(failed?"Scores Not Submitted":"Submitted Scores")+'</h3>'+
          '<div class="tablewrap scores-result-table"><table><thead><tr><th>Student</th><th>CA</th>'+
          '<th>Assignment</th><th>Exam</th><th>Total</th><th>Grade</th></tr></thead><tbody>'+
          pagerSlice("scores-submitted-list",rows).map(function(r){
            return '<tr><td class="scores-result-student"><b>'+esc(r.name||"Student")+"</b>"+
              (r.edited?' <span class="tag score-edited-tag">Edited</span>':"")+"</td>"+
              '<td data-label="CA">'+esc(r.ca)+'</td><td data-label="Assignment">'+esc(r.assignment)+
              '</td><td data-label="Exam">'+esc(r.exam)+'</td>'+
              '<td data-label="Total"><b>'+esc(r.total)+'</b></td><td data-label="Grade">'+esc(r.grade)+"</td></tr>";
          }).join("")+"</tbody></table></div>"+pagerHtml("scores-submitted-list",rows.length)
        : "");
  }else{
    details='<p class="receipt-success-text">Submitted scores stay editable on the Enter Scores page '+
      'until Admin publishes the results.</p>';
  }
  var icon=failed
    ? '<div class="receipt-tick assignment-result-failed" aria-hidden="true"><svg viewBox="0 0 52 52" focusable="false">'+
      '<circle class="receipt-tick-circle" cx="26" cy="26" r="24" fill="none"/>'+
      '<path class="receipt-tick-check assignment-result-cross" fill="none" d="M17 17l18 18M35 17L17 35"/></svg></div>'
    : '<div class="receipt-tick" aria-hidden="true"><svg viewBox="0 0 52 52" focusable="false">'+
      '<circle class="receipt-tick-circle" cx="26" cy="26" r="24" fill="none"/>'+
      '<path class="receipt-tick-check" fill="none" d="M14 27l8 8 16-17"/></svg></div>';
  portalChrome("scores",
    '<div class="receipt-success-wrap"><section class="card receipt-success-card" aria-live="polite">'+
    icon+
    '<h2 class="sans receipt-success-title">'+(failed?"Scores Submission Failed":"Scores Submitted Successfully")+'</h2>'+
    '<p class="receipt-success-text">'+(failed
      ? "The scores were not submitted. Please check the reason below, then go back to Enter Scores and try again."
      : "Thank you. The scores below have been submitted for Admin to publish. "+
        "If you made a mistake, you can still edit them on Enter Scores and submit again, "+
        "as long as the results have not been published yet.")+'</p>'+
    details+
    '<div class="receipt-success-actions">'+
    '<a class="btn" href="#/portal/scores">'+(failed?"Back to Enter Scores to Try Again":"Back to Enter Scores")+'</a>'+
    '<a class="btn alt" href="#/portal/dashboard">Go to Dashboard</a>'+
    '</div></section></div>');
  pagerBind(document,"scores-submitted-list",renderPage);
  }
  renderPage();
}

function pageEnterScores(){
  portalChrome("scores",
    '<h2 class="sans">Enter Scores</h2><div id="scores-msg" aria-live="polite"></div>'+
    '<div class="card" style="margin-bottom:1rem"><p class="sans" id="scheme-note">Loading mark scheme...</p>'+
    '<div class="dash-filters">'+
    '<label>Subject<select id="score-subject"><option value="">Loading subjects...</option></select></label>'+
    '<label>Class<select id="score-class">'+classOptions("","All classes")+'</select></label>'+
    '<label>Session<select id="score-session">'+sessionOptions(admissionSessions()[0])+'</select></label>'+
    '<label>Term<select id="score-term">'+termOptions("First Term")+'</select></label>'+
    '</div><p><button type="button" class="btn" id="score-load">Load Students</button></p></div>'+
    '<div id="scores-box">'+emptyBox("Choose a subject, then load students.")+"</div>"+
    '<div class="card teacher-comments-card" style="margin-top:1rem">'+
    '<h3>Teacher\u2019s Comments</h3><div id="comment-msg" aria-live="polite"></div>'+
    '<div class="dash-filters">'+
    '<label>Class<select id="comment-class">'+classOptions("","All classes")+'</select></label>'+
    '<label>Session<select id="comment-session">'+sessionOptions(admissionSessions()[0])+'</select></label>'+
    '<label>Term<select id="comment-term">'+termOptions("First Term")+'</select></label>'+
    '</div>'+
    '<div class="student-search-wrap"><label for="comment-search">Search student</label>'+
    '<input id="comment-search" type="search" placeholder="Name, admission number or class" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="comment-student-suggestions" aria-autocomplete="list">'+
    '<div class="student-suggestions" id="comment-student-suggestions" role="listbox" hidden></div></div>'+
    '<label for="comment-student">Student</label>'+
    '<select id="comment-student"><option value="">Loading students...</option></select>'+
    '<p class="subject-pager-note" id="comment-student-note"></p>'+
    '<div id="comment-meta" class="teacher-comment-meta sans"></div>'+
    '<label for="comment-text">Teacher\u2019s comment</label>'+
    '<textarea id="comment-text" rows="3" maxlength="1000" disabled '+
    'placeholder="Write the class teacher\u2019s comment for this student"></textarea>'+
    '<p class="sans teacher-comment-help">Leave the comment blank and save to use the automatic comment from the student\u2019s average.</p>'+
    '<p style="display:flex;gap:.6rem;flex-wrap:wrap">'+
    '<button type="button" class="btn alt" id="comment-load">Load Students</button>'+
    '<button type="button" class="btn" id="comment-save" disabled>Save Comment</button>'+
    '<button type="button" class="btn alt" id="comment-clear" disabled>Clear Manual Comment</button>'+
    "</p></div>");
  var settings={}, scheme=markSchemeOf({}), students=[], existing={}, teacherAssignments=[];
  /* Typed marks live here keyed by student, so paging through
     8 students at a time never loses unsaved scores, and Save /
     Submit covers every student, not only the visible page. */
  var scoreInputs={};
  var commentStudents=[];
  pagerReset("enter-scores");
  function numOrNull(v){
    v=String(v==null?"":v).trim(); if(v==="") return null;
    var n=Number(v); return isNaN(n)?NaN:n;
  }
  function rowTotal(tr){
    var vals=["ca","assignment","exam"].map(function(k){
      var n=numOrNull(tr.querySelector('[data-score="'+k+'"]').value);
      return n==null||isNaN(n)?0:n;
    });
    return vals[0]+vals[1]+vals[2];
  }
  function paintRow(tr){
    var total=rowTotal(tr);
    tr.querySelector("[data-total]").textContent=total;
    tr.querySelector("[data-grade]").textContent=gradeFor(total);
  }
  function statusHtml(ex){
    if(!ex||!ex.status) return '<span class="tag score-status-tag">Not entered</span>';
    var label=ex.status==="submitted" ? "Submitted \u00b7 Editable"
      : ex.status==="draft" ? "Draft \u00b7 Editable"
      : isAdmin() ? "Published \u00b7 Edit returns to Submitted"
      : "Published \u00b7 Locked";
    var edited="";
    if(ex.edited_at){
      var dt=new Date(ex.edited_at);
      edited="<br><small>Edited "+esc(isNaN(dt)?ex.edited_at:
        dt.toLocaleString("en-NG",{day:"numeric",month:"short",hour:"numeric",minute:"2-digit"}))+"</small>";
    }
    return '<span class="tag score-status-tag score-status-'+esc(ex.status)+'">'+esc(label)+"</span>"+edited;
  }
  function renderStudents(){
    var box=document.getElementById("scores-box"); if(!box) return;
    if(!students.length){
      box.innerHTML=emptyBox("No students found for that subject and class. Students appear here when they register the subject, or when their class is selected.");
      return;
    }
    box.innerHTML='<div class="card"><div class="tablewrap"><table class="score-table"><thead><tr>'+
      "<th>Student</th><th>Class</th>"+
      "<th>CA ("+esc(scheme.ca)+")</th><th>Assignment ("+esc(scheme.assignment)+")</th>"+
      "<th>Exam ("+esc(scheme.exam)+")</th><th>Total (100)</th><th>Grade</th><th>Status</th>"+
      "</tr></thead><tbody>"+
      pagerSlice("enter-scores",students).map(function(st){
        var ex=existing[st.user_id]||{};
        var typed=scoreInputs[st.user_id]||{};
        var locked=ex.status==="published"&&!isAdmin();
        function input(kind,max,value){
          return '<input type="number" min="0" max="'+esc(max)+'" step="0.5" data-score="'+kind+
            '" value="'+esc(value==null?"":value)+'" aria-label="'+kind+" score for "+
            esc(st.full_name||"student")+' (maximum '+esc(max)+')"'+(locked?" disabled":"")+">";
        }
        return '<tr data-student="'+esc(st.user_id)+'"><td><b>'+esc(st.full_name||"")+"</b>"+
          (st.admission_number?"<br><small>"+esc(st.admission_number)+"</small>":"")+
          (st.registered?' <span class="tag">Registered</span>':"")+"</td>"+
          "<td>"+esc(st.current_class||"")+"</td>"+
          "<td>"+input("ca",scheme.ca,typed.ca!=null?typed.ca:ex.ca_score)+"</td>"+
          "<td>"+input("assignment",scheme.assignment,typed.assignment!=null?typed.assignment:ex.assignment_score)+"</td>"+
          "<td>"+input("exam",scheme.exam,typed.exam!=null?typed.exam:ex.exam_score)+"</td>"+
          '<td><b data-total>0</b></td><td data-grade></td>'+
          "<td>"+statusHtml(ex)+"</td></tr>";
      }).join("")+"</tbody></table></div>"+pagerHtml("enter-scores",students.length)+
      '<p class="sans">Showing 8 students per page. Marks you type are kept when you move between pages, and Save Draft / Submit Scores covers every student. Save Draft keeps partial marks. Submit Scores sends complete marks for Admin to publish. Submitted scores stay editable here if you made a mistake: change the marks and click Submit Scores again. Once Admin publishes, teachers can no longer edit. Total can never pass 100.</p>'+
      '<p style="display:flex;gap:.6rem;flex-wrap:wrap">'+
      '<button type="button" class="btn alt" id="scores-draft">Save Draft</button>'+
      '<button type="button" class="btn" id="scores-submit">Submit Scores</button></p></div>';
    Array.prototype.forEach.call(box.querySelectorAll("tr[data-student]"),function(tr){
      paintRow(tr);
      var uid=tr.getAttribute("data-student");
      Array.prototype.forEach.call(tr.querySelectorAll("[data-score]"),function(inp){
        inp.addEventListener("input",function(){
          if(!scoreInputs[uid]) scoreInputs[uid]={};
          scoreInputs[uid][inp.getAttribute("data-score")]=inp.value;
          paintRow(tr);
        });
      });
    });
    pagerBind(box,"enter-scores",renderStudents);
    document.getElementById("scores-draft").addEventListener("click",function(){saveScores("draft",this);});
    document.getElementById("scores-submit").addEventListener("click",function(){saveScores("submitted",this);});
  }
  function saveScores(status,btn){
    var subject=val("score-subject"), className=val("score-class")||null;
    var session=val("score-session"), term=val("score-term");
    var rows=[], incomplete=0, invalid="";
    function resultDetails(state,error){
      var list=rows.map(function(row){
        var total=(row.ca_score||0)+(row.assignment_score||0)+(row.exam_score||0);
        return {name:row.student_name,ca:row.ca_score,assignment:row.assignment_score,
          exam:row.exam_score,total:total,grade:gradeFor(total),edited:!!row._edited};
      });
      return {status:state,subject:subject,className:className,session:session,term:term,
        students:list,incomplete:incomplete,
        editedCount:list.filter(function(r){return r.edited;}).length,
        error:error||""};
    }
    function fail(message){
      if(status==="submitted") showScoresResult(resultDetails("failed",message));
      else dashMsg("scores-msg",message);
    }
    /* Sync the visible page first, then read every student from
       scoreInputs so off-page marks are saved too. */
    Array.prototype.forEach.call(
      document.querySelectorAll("#scores-box tr[data-student]"),function(tr){
        var uid0=tr.getAttribute("data-student");
        if(!scoreInputs[uid0]) scoreInputs[uid0]={};
        ["ca","assignment","exam"].forEach(function(k){
          scoreInputs[uid0][k]=tr.querySelector('[data-score="'+k+'"]').value;
        });
      });
    students.forEach(function(st){
        var uid=st.user_id;
        var typed=scoreInputs[uid]||{};
        var ex0=existing[uid]||{};
        var ca=numOrNull(typed.ca!=null?typed.ca:ex0.ca_score);
        var asg=numOrNull(typed.assignment!=null?typed.assignment:ex0.assignment_score);
        var exam=numOrNull(typed.exam!=null?typed.exam:ex0.exam_score);
        if(ca==null&&asg==null&&exam==null) return;
        if([ca,asg,exam].some(function(n){return n!=null&&(isNaN(n)||n<0);}))
          invalid="Marks cannot be negative or blank text.";
        if(ca!=null&&ca>scheme.ca) invalid="CA mark is above "+scheme.ca+".";
        if(asg!=null&&asg>scheme.assignment) invalid="Assignment mark is above "+scheme.assignment+".";
        if(exam!=null&&exam>scheme.exam) invalid="Exam mark is above "+scheme.exam+".";
        if((ca||0)+(asg||0)+(exam||0)>100) invalid="A total is above 100.";
        if(status==="submitted"&&(ca==null||asg==null||exam==null)){
          incomplete++; return;
        }
        if(existing[uid]&&existing[uid].status==="published"&&!isAdmin()) return;
        var ex=existing[uid]||null;
        var edited=!!(ex&&ex.status==="submitted"&&(
          Number(ex.ca_score)!==ca||Number(ex.assignment_score)!==asg||
          Number(ex.exam_score)!==exam));
        rows.push({
          student_user_id:uid, student_name:st.full_name||null,
          admission_number:st.admission_number||null,
          class_name:className||st.current_class||null,
          subject_name:subject, session_name:session,
          term_name:term,
          ca_score:ca, assignment_score:asg, exam_score:exam,
          ca_max:scheme.ca, assignment_max:scheme.assignment, exam_max:scheme.exam,
          /* Admin editing a published score sends it back to submitted
             (database guard does the same); it must be republished. */
          status:status,
          entered_by:ex&&ex.entered_by?ex.entered_by:state.user.id,
          _edited:edited
        });
    });
    if(invalid){fail(invalid);return;}
    if(!rows.length){
      fail(status==="submitted"
        ? "No complete scores to submit. CA, Assignment and Exam are all needed for each student."
        : "Enter at least one mark first.");
      return;
    }
    btn.disabled=true;
    sb.from("subjects").select("id").eq("name",subject).maybeSingle().then(function(r){
      if(r.error) throw r.error;
      if(r.data) rows.forEach(function(row){row.subject_id=r.data.id;});
      /* Unique index is on lower(subject_name), so save row by row:
         update the loaded score (draft or submitted, both editable),
         insert a new one otherwise. .select() exposes silent
         zero-row saves blocked by row-level security. */
      return Promise.all(rows.map(function(row){
        var payload=Object.assign({},row); delete payload._edited;
        if(existing[row.student_user_id])
          return sb.from("student_scores").update(payload)
            .eq("id",existing[row.student_user_id].id).select("id");
        return sb.from("student_scores").insert(payload).select("id");
      }));
    }).then(function(results){
      btn.disabled=false;
      var failed=(results||[]).filter(function(x){return x&&x.error;});
      var empty=(results||[]).filter(function(x){return x&&!x.error&&(!x.data||!x.data.length);});
      if(failed.length) throw failed[0].error;
      if(empty.length) throw new Error(empty.length+" score(s) could not be saved. "+
        "They may already be published, or the subject is no longer assigned to you.");
    }).then(function(){
      if(status==="submitted"){
        showScoresResult(resultDetails("success",""));
        return;
      }
      dashMsg("scores-msg","Draft saved. "+rows.length+" student(s) saved.",true);
      loadStudents();
    },function(err){
      btn.disabled=false;
      fail(setupMissing(err)
        ? "Score entry is not switched on yet. Run migrations 012 and 014 in Supabase."
        : "Could not save scores. "+(err.message||""));
    });
  }
  function loadStudents(){
    pagerReset("enter-scores"); scoreInputs={};
    var subject=val("score-subject");
    if(!subject){dashMsg("scores-msg","Select a subject first.");return;}
    var box=document.getElementById("scores-box");
    box.innerHTML=emptyBox("Loading students...");
    sb.rpc("list_students_for_scores",{
      p_subject_name:subject, p_class_name:val("score-class")||null,
      p_session_name:val("score-session"), p_term_name:val("score-term")
    }).then(function(r){
      if(r.error){
        box.innerHTML=setupMissing(r.error)
          ? emptyBox("Score entry is being set up. Please try again after the school runs the latest update (migration 012).")
          : emptyBox("Students could not be loaded. "+(r.error.message||""));
        return;
      }
      students=r.data||[];
      return sb.from("student_scores").select("*")
        .eq("subject_name",subject)
        .eq("session_name",val("score-session"))
        .eq("term_name",val("score-term")).limit(1000);
    }).then(function(r){
      if(!r) return;
      existing={};
      (r.data||[]).forEach(function(row){
        existing[row.student_user_id]=row;
        scoreInputs[row.student_user_id]={
          ca:row.ca_score==null?"":String(row.ca_score),
          assignment:row.assignment_score==null?"":String(row.assignment_score),
          exam:row.exam_score==null?"":String(row.exam_score)};
      });
      renderStudents();
    });
  }

  /* ----- Teacher's Comments (migration 019) ----- */
  function commentStudentById(id){
    return commentStudents.filter(function(st){
      return st.student_user_id===id;
    })[0]||null;
  }
  function paintCommentStudent(){
    var sel=document.getElementById("comment-student");
    var text=document.getElementById("comment-text");
    var meta=document.getElementById("comment-meta");
    var save=document.getElementById("comment-save");
    var clear=document.getElementById("comment-clear");
    if(!sel||!text||!meta) return;
    var st=commentStudentById(sel.value);
    if(!st){
      text.value=""; text.disabled=true;
      if(save) save.disabled=true;
      if(clear) clear.disabled=true;
      meta.innerHTML=commentStudents.length
        ? "Select a student to write a Teacher\u2019s comment."
        : "No students you can comment on were found for this class, session and term.";
      return;
    }
    text.disabled=false;
    if(save) save.disabled=false;
    if(clear) clear.disabled=!st.comment;
    text.value=st.comment||"";
    var bits=[];
    bits.push("<b>"+esc(st.student_name||"Student")+"</b>");
    if(st.admission_number) bits.push(esc(st.admission_number));
    if(st.class_name||st.current_class)
      bits.push(esc(st.class_name||st.current_class));
    if(st.average!=null&&st.average!=="")
      bits.push("Average "+esc(Number(st.average).toFixed(1))+
        (st.subjects_count?" from "+esc(st.subjects_count)+" subject(s)":""));
    bits.push(st.published?"Results published":"Results not published yet");
    var auto=st.auto_comment||autoTeacherComment(st.average);
    meta.innerHTML=bits.join(" &middot; ")+
      (auto?'<div class="teacher-comment-auto"><b>Automatic comment:</b> '+
        esc(auto)+"</div>":"")+
      (st.comment
        ? '<div class="teacher-comment-auto"><b>Saved manual comment</b>'+
          (st.comment_author_name?" by "+esc(st.comment_author_name):"")+
          (st.comment_updated_at?" &middot; "+
            esc(String(st.comment_updated_at).slice(0,10)):"")+"</div>"
        : '<div class="teacher-comment-auto">No manual comment saved; the automatic comment will show on the result sheet.</div>');
  }
  var commentActiveSuggestion=-1;
  function hideCommentSuggestions(){
    var box=document.getElementById("comment-student-suggestions");
    var input=document.getElementById("comment-search");
    if(box){box.hidden=true;box.innerHTML="";}
    if(input) input.setAttribute("aria-expanded","false");
    commentActiveSuggestion=-1;
  }
  function renderCommentSuggestions(shown){
    var box=document.getElementById("comment-student-suggestions");
    var input=document.getElementById("comment-search");
    if(!box||!input) return;
    var q=input.value.trim();
    if(!q){hideCommentSuggestions();return;}
    var matched=shown.slice(0,8);
    box.innerHTML=matched.length
      ? matched.map(function(st,i){
          var meta=[st.class_name||st.current_class,st.admission_number]
            .filter(Boolean).join(" \u00b7 ");
          return '<button type="button" class="student-suggestion'+
            (i===commentActiveSuggestion?" active":"")+
            '" role="option" data-comment-student-id="'+
            esc(st.student_user_id)+'"><b>'+
            esc(st.student_name||"Student")+'</b>'+
            (meta?'<span>'+esc(meta)+'</span>':"")+'</button>';
        }).join("")
      : '<div class="student-suggestions-empty">No student matches "'+
        esc(q)+'". Check the spelling, or search by class or admission number.</div>';
    box.hidden=false;
    input.setAttribute("aria-expanded","true");
    Array.prototype.forEach.call(
      box.querySelectorAll("[data-comment-student-id]"),function(btn){
        btn.addEventListener("pointerdown",function(e){
          e.preventDefault();
          selectCommentStudent(btn.getAttribute("data-comment-student-id"));
        });
      });
  }
  function selectCommentStudent(id){
    var st=commentStudentById(id);
    var input=document.getElementById("comment-search");
    if(st&&input) input.value=st.student_name||"";
    renderCommentStudents(id);
    var sel=document.getElementById("comment-student");
    if(sel) sel.value=id||"";
    hideCommentSuggestions();
    paintCommentStudent();
  }
  function renderCommentStudents(preserveId){
    var sel=document.getElementById("comment-student");
    var note=document.getElementById("comment-student-note");
    if(!sel) return;
    var q=val("comment-search");
    var shown=commentStudents.filter(function(st){
      return searchMatch(q,[st.student_name,st.admission_number,
        st.class_name,st.current_class]);
    });
    var options=shown.slice(0,8);
    var keep=preserveId||sel.value;
    if(keep&&commentStudentById(keep)&&
       !options.some(function(st){return st.student_user_id===keep;})){
      options.push(commentStudentById(keep));
    }
    sel.innerHTML=options.length
      ? options.map(function(st){
          return '<option value="'+esc(st.student_user_id)+'">'+
            esc(st.student_name||"Student")+
            (st.admission_number?" — "+esc(st.admission_number):"")+
            ((st.class_name||st.current_class)
              ? " — "+esc(st.class_name||st.current_class):"")+
            "</option>";
        }).join("")
      : '<option value="">No student found</option>';
    if(keep&&commentStudentById(keep)) sel.value=keep;
    if(note){
      note.textContent=shown.length>8
        ? "Showing 8 of "+shown.length+" students. Search by name or admission number to find the student."
        : shown.length+" student(s) found.";
    }
    paintCommentStudent();
    renderCommentSuggestions(shown);
  }
  function loadTeacherComments(preserveId){
    var sel=document.getElementById("comment-student");
    if(!sel) return Promise.resolve();
    sel.innerHTML='<option value="">Loading students...</option>';
    return sb.rpc("list_students_for_teacher_comments",{
      p_class_name:val("comment-class")||null,
      p_session_name:val("comment-session"),
      p_term_name:val("comment-term")
    }).then(function(r){
      if(r.error){
        commentStudents=[];
        sel.innerHTML='<option value="">Students could not be loaded</option>';
        dashMsg("comment-msg",setupMissing(r.error)
          ? "Teacher\u2019s comments are not switched on yet. Run migration 019 in Supabase."
          : "Students for Teacher\u2019s comments could not be loaded. "+
            (r.error.message||""));
        paintCommentStudent();
        return;
      }
      commentStudents=r.data||[];
      renderCommentStudents(preserveId);
    },function(err){
      commentStudents=[];
      sel.innerHTML='<option value="">Students could not be loaded</option>';
      dashMsg("comment-msg",setupMissing(err)
        ? "Teacher\u2019s comments are not switched on yet. Run migration 019 in Supabase."
        : "Students for Teacher\u2019s comments could not be loaded. "+
          ((err&&err.message)||""));
      paintCommentStudent();
    });
  }
  function saveTeacherComment(clearManual,btn){
    var studentId=val("comment-student");
    var st=commentStudentById(studentId);
    if(!st){dashMsg("comment-msg","Select a student first.");return;}
    var comment=clearManual?"":val("comment-text");
    if(btn) btn.disabled=true;
    sb.rpc("save_teacher_comment",{
      p_student_user_id:studentId,
      p_class_name:val("comment-class")||st.class_name||st.current_class||null,
      p_session_name:val("comment-session"),
      p_term_name:val("comment-term"),
      p_comment:comment
    }).then(function(r){
      if(btn) btn.disabled=false;
      if(r.error){
        dashMsg("comment-msg",setupMissing(r.error)
          ? "Teacher\u2019s comments are not switched on yet. Run migration 019 in Supabase."
          : "Could not save Teacher\u2019s comment. "+(r.error.message||""));
        return;
      }
      var resolved=r.data&&r.data.teacher_comment;
      dashMsg("comment-msg",
        (clearManual
          ? "Manual comment cleared. "
          : "Teacher\u2019s comment saved. ")+
        (resolved?"Result sheet will show: "+resolved:""),true);
      loadTeacherComments(studentId);
    },function(err){
      if(btn) btn.disabled=false;
      dashMsg("comment-msg",setupMissing(err)
        ? "Teacher\u2019s comments are not switched on yet. Run migration 019 in Supabase."
        : "Could not save Teacher\u2019s comment. "+((err&&err.message)||""));
    });
  }
  function loadCommentClasses(){
    var sel=document.getElementById("comment-class");
    if(!sel) return Promise.resolve();
    return sb.from("classes").select("name,is_active").order("name").limit(1000)
      .then(function(r){
        if(r.error||!r.data||!r.data.length) return;
        var keep=sel.value;
        var names=[];
        r.data.forEach(function(c){
          if(c.is_active!==false&&c.name&&names.indexOf(c.name)<0)
            names.push(c.name);
        });
        if(keep&&names.indexOf(keep)<0) names.push(keep);
        sel.innerHTML='<option value="">All classes</option>'+
          names.map(function(name){
            return '<option'+(name===keep?" selected":"")+'>'+
              esc(name)+"</option>";
          }).join("");
        sel.value=keep;
      },function(){});
  }
  document.getElementById("comment-load").addEventListener("click",function(){
    loadTeacherComments(val("comment-student"));
  });
  ["comment-class","comment-session","comment-term"].forEach(function(id){
    document.getElementById(id).addEventListener("change",function(){
      loadTeacherComments();
    });
  });
  var commentSearchInput=document.getElementById("comment-search");
  commentSearchInput.addEventListener("input",function(){
    commentActiveSuggestion=-1;
    renderCommentStudents(val("comment-student"));
  });
  commentSearchInput.addEventListener("focus",function(){
    renderCommentStudents(val("comment-student"));
  });
  commentSearchInput.addEventListener("blur",function(){
    setTimeout(hideCommentSuggestions,150);
  });
  commentSearchInput.addEventListener("keydown",function(e){
    var box=document.getElementById("comment-student-suggestions");
    var items=box?box.querySelectorAll("[data-comment-student-id]"):[];
    if(e.key==="ArrowDown"||e.key==="ArrowUp"){
      if(!items.length) return;
      e.preventDefault();
      commentActiveSuggestion=e.key==="ArrowDown"
        ? Math.min(commentActiveSuggestion+1,items.length-1)
        : Math.max(commentActiveSuggestion-1,0);
      renderCommentStudents(val("comment-student"));
    }else if(e.key==="Enter"){
      if(items.length){
        e.preventDefault();
        var pick=items[commentActiveSuggestion>=0?commentActiveSuggestion:0];
        selectCommentStudent(pick.getAttribute("data-comment-student-id"));
      }
    }else if(e.key==="Escape"){
      hideCommentSuggestions();
    }
  });
  document.getElementById("comment-student").addEventListener("change",function(){
    var st=commentStudentById(this.value);
    if(st) commentSearchInput.value=st.student_name||"";
    hideCommentSuggestions();
    paintCommentStudent();
  });
  document.getElementById("comment-save").addEventListener("click",function(){
    saveTeacherComment(false,this);
  });
  document.getElementById("comment-clear").addEventListener("click",function(){
    saveTeacherComment(true,this);
  });

  document.getElementById("score-load").addEventListener("click",loadStudents);
  ["score-subject","score-class","score-session","score-term"].forEach(function(id){
    document.getElementById(id).addEventListener("change",function(){
      if(id==="score-subject"&&teacherAssignments.length){
        var scoped=teacherAssignments.filter(function(a){
          return a.subject_name===val("score-subject")&&a.class_name;});
        var unscoped=teacherAssignments.some(function(a){
          return a.subject_name===val("score-subject")&&!a.class_name;});
        if(!unscoped&&scoped.length===1)
          document.getElementById("score-class").value=scoped[0].class_name;
      }
      if(val("score-subject")) loadStudents();
    });
  });
  dashSettings().then(function(s){
    settings=s; scheme=markSchemeOf(s);
    document.getElementById("scheme-note").innerHTML=
      "<b>Mark scheme:</b> CA "+esc(scheme.ca)+" + Assignment "+esc(scheme.assignment)+
      " + Exam "+esc(scheme.exam)+" = <b>100</b>. "+
      (isAdmin()?"Change it in School Settings; the three maxima must total 100."
                :"Only subjects assigned to you are listed.");
    if(s.current_session) document.getElementById("score-session").value=s.current_session;
    if(s.current_term) document.getElementById("score-term").value=s.current_term;
    if(s.current_session) document.getElementById("comment-session").value=s.current_session;
    if(s.current_term) document.getElementById("comment-term").value=s.current_term;
    loadCommentClasses().then(function(){loadTeacherComments();});
    var sel=document.getElementById("score-subject");
    if(isAdmin()){
      sel.innerHTML=subjectOptions("");
      loadSubjectNames().then(function(){
        var keep=sel.value;
        sel.innerHTML=subjectOptions(keep);
      });
      return;
    }
    sb.from("teacher_subjects").select("subject_name,class_name")
      .eq("teacher_user_id",state.user.id).order("subject_name").then(function(r){
        if(r.error){
          sel.innerHTML='<option value="">Subjects could not be loaded</option>';
          document.getElementById("scores-box").innerHTML=setupMissing(r.error)
            ? emptyBox("Score entry is being set up. Please try again after the school runs the latest update (migration 012).")
            : emptyBox("Your assigned subjects could not be loaded.");
          return;
        }
        teacherAssignments=r.data||[];
        var seen={}, subjects=[];
        teacherAssignments.forEach(function(a){
          var key=a.subject_name.toLowerCase();
          if(!seen[key]){seen[key]=true;subjects.push(a.subject_name);}
        });
        sel.innerHTML=subjects.length
          ? '<option value="">Select subject</option>'+subjects.map(function(sub){
              return "<option>"+esc(sub)+"</option>";}).join("")
          : '<option value="">No subjects assigned yet</option>';
        if(!subjects.length)
          document.getElementById("scores-box").innerHTML=
            emptyBox("No subjects assigned yet. Ask Admin or Super Admin to assign your subjects under Teachers.");
      });
  });
}

/* Fresh result page after Publish Results, so Admin/Super Admin
   clearly sees publishing succeeded or failed. Details are kept in
   sessionStorage so a refresh still shows them. */
function showPublishResult(details){
  try{ sessionStorage.setItem("qrc_last_publish_result",JSON.stringify(details)); }catch(e){}
  go("portal/results-published");
}
function pageResultsPublished(){
  var d=null;
  try{ d=JSON.parse(sessionStorage.getItem("qrc_last_publish_result")||"null"); }catch(e){ d=null; }
  var failed=!!(d&&d.status==="failed");
  function row(label,value){
    return value==null||value===""?""
      :'<div class="receipt-success-row"><span>'+esc(label)+'</span><b>'+esc(value)+'</b></div>';
  }
  var details="";
  if(d){
    details='<div class="receipt-success-details">'+
      row("Session",d.session)+
      row("Term",d.term)+
      row("Class",d.className||"All classes")+
      (failed?"":row("Published subject results",String(d.published||0))+
        row("Students",String(d.students||0))+
        row("Skipped (no admission number)",String(d.skipped||0)))+
      '</div>'+
      (d.error?'<div class="msg err assignment-result-error" role="alert"><strong>Reason:</strong> '+esc(d.error)+'</div>':"")+
      (!failed&&d.skipped
        ? '<div class="msg info assignment-result-error">Skipped scores belong to students without an admission number. Assign admission numbers under Students, then publish again.</div>'
        : "")+
      (!failed&&!d.published
        ? '<div class="msg info assignment-result-error">No submitted scores were ready to publish for this selection. Teachers must submit scores first, then publish again.</div>'
        : "");
  }else{
    details='<p class="receipt-success-text">Published results are available for PIN result checking and student dashboards.</p>';
  }
  var icon=failed
    ? '<div class="receipt-tick assignment-result-failed" aria-hidden="true"><svg viewBox="0 0 52 52" focusable="false">'+
      '<circle class="receipt-tick-circle" cx="26" cy="26" r="24" fill="none"/>'+
      '<path class="receipt-tick-check assignment-result-cross" fill="none" d="M17 17l18 18M35 17L17 35"/></svg></div>'
    : '<div class="receipt-tick" aria-hidden="true"><svg viewBox="0 0 52 52" focusable="false">'+
      '<circle class="receipt-tick-circle" cx="26" cy="26" r="24" fill="none"/>'+
      '<path class="receipt-tick-check" fill="none" d="M14 27l8 8 16-17"/></svg></div>';
  portalChrome("results-admin",
    '<div class="receipt-success-wrap"><section class="card receipt-success-card" aria-live="polite">'+
    icon+
    '<h2 class="sans receipt-success-title">'+(failed?"Results Publishing Failed":"Results Published Successfully")+'</h2>'+
    '<p class="receipt-success-text">'+(failed
      ? "The results were not published. Please check the reason below, then go back to Results and try again."
      : "Students can now check these results with their admission number and result PIN, and signed-in students will see them on their dashboard.")+'</p>'+
    details+
    '<div class="receipt-success-actions">'+
    '<a class="btn" href="#/portal/results-admin">'+(failed?"Back to Results to Try Again":"Back to Results")+'</a>'+
    '<a class="btn alt" href="#/portal/dashboard">Go to Dashboard</a>'+
    '</div></section></div>');
}

function pageResultsAdmin(){
  portalChrome("results-admin",
    '<h2 class="sans">Results</h2><div id="results-msg" aria-live="polite"></div>'+
    '<div class="card"><h3>Publish Results</h3>'+
    '<div class="dash-filters">'+
    '<label>Session<select id="pub-session">'+sessionOptions(admissionSessions()[0])+'</select></label>'+
    '<label>Term<select id="pub-term">'+termOptions("First Term")+'</select></label>'+
    '<label>Class<select id="pub-class">'+classOptions("","All classes")+'</select></label>'+
    '</div>'+
    '<section class="completeness" aria-labelledby="completeness-title">'+
    '<div class="completeness-head"><div><h3 id="completeness-title">Score Submission Status</h3></div>'+
    '<button type="button" class="btn alt small" id="completeness-refresh">Refresh status</button></div>'+
    '<label for="completeness-search">Search submission status</label>'+
    '<input id="completeness-search" type="search" placeholder="Subject, class, teacher or missing student" autocomplete="off">'+
    '<div id="pub-completeness">'+emptyBox("Loading score submission status...")+"</div></section>"+
    '<div id="pub-counts">'+emptyBox("Loading score counts...")+"</div>"+
    '<p><button type="button" class="btn" id="pub-btn">Publish Submitted Results</button></p></div>');

  var completeness=null;
  pagerReset("completeness");
  var completenessKey="";
  var completenessError=null;
  var completenessLoadId=0;

  function selection(){
    return {
      session:val("pub-session"),
      term:val("pub-term"),
      className:val("pub-class")||null
    };
  }
  function selectionKey(sel){
    return [sel.session,sel.term,sel.className||""].join("|");
  }
  function num(v){
    var n=Number(v);
    return isFinite(n)?n:0;
  }
  function progressBar(percent,label){
    var p=Math.max(0,Math.min(100,num(percent)));
    return '<div class="completeness-progress" role="progressbar" aria-label="'+
      esc(label||"Complete")+'" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+p+'">'+
      '<span style="width:'+p+'%"></span></div>'+
      '<div class="completeness-percent">'+p+'% complete</div>';
  }
  function statusTag(status){
    var cls=status==="Complete"?"complete":(status==="Not started"?"not-started":"incomplete");
    return '<span class="tag completeness-status completeness-status-'+cls+'">'+esc(status)+"</span>";
  }
  function renderCompleteness(data){
    var box=document.getElementById("pub-completeness");
    if(!box) return;
    var summary=(data&&data.summary)||{};
    var rows=(data&&data.rows)||[];
    var expected=num(summary.expected), draft=num(summary.draft),
      submitted=num(summary.submitted), published=num(summary.published),
      missing=num(summary.missing), incomplete=num(summary.incomplete),
      incompleteRows=num(summary.incomplete_rows);
    var cards=[
      ["Expected scores",expected],
      ["Submitted",submitted],
      ["Published",published],
      ["Draft only",draft],
      ["Missing",missing]
    ];
    var banner;
    if(!rows.length){
      banner='<div class="msg info">No teacher subject assignments were found for this selection, so there is nothing to track yet. Assign subjects to teachers under Teachers, then refresh this status.</div>';
    }else if(incompleteRows===0&&expected>0){
      banner='<div class="msg ok"><strong>All expected scores are in.</strong> Every assigned subject/class below is complete for this session and term.</div>';
    }else{
      banner='<div class="msg err"><strong>Not complete yet:</strong> '+
        incompleteRows+" subject/class assignment(s) still need attention, with "+
        incomplete+" student score(s) draft or missing. Publishing is still allowed, but those students will not have complete results.</div>";
    }
    var searchQ=val("completeness-search");
    var shownRows=rows.filter(function(row){
      var missingNames=(row.incomplete_students||[]).map(function(st){
        return [st.student_name,st.admission_number,st.class_name,st.status].join(" ");
      }).join(" ");
      return searchMatch(searchQ,[row.subject_name,row.class_name||"All classes",
        row.teacher_name,row.teacher_email,row.status,missingNames]);
    });
    var table="";
    if(rows.length&&!shownRows.length){
      table=emptyBox("No subject, class, teacher or missing student matches that search.");
    }else if(rows.length){
      table='<div class="tablewrap completeness-tablewrap"><table class="completeness-table"><thead><tr>'+
        '<th>Subject</th><th>Class</th><th>Teacher</th><th>Expected</th><th>Draft</th>'+
        '<th>Submitted</th><th>Published</th><th>Missing</th><th>Complete</th><th>Status</th>'+
        '<th>Missing / draft students</th></tr></thead><tbody>'+
        pagerSlice("completeness",shownRows).map(function(row,rowIdx){
          var students=row.incomplete_students||[];
          var missKey="completeness-missing-"+(pagerPage("completeness",shownRows.length)-1)*PAGE_SIZE+"-"+rowIdx;
          var details=students.length
            ? '<details class="completeness-details"><summary>View '+students.length+
              ' student(s)</summary><ul>'+
              pagerSlice(missKey,students).map(function(st){
                return '<li><span><b>'+esc(st.student_name||"Student")+"</b>"+
                  (st.admission_number?' <span class="completeness-muted">('+esc(st.admission_number)+")</span>":"")+
                  (st.class_name?' <span class="completeness-muted">'+esc(st.class_name)+"</span>":"")+
                  '</span><span class="tag '+(st.status==="draft"?"score-status-draft":"completeness-status-incomplete")+'">'+
                  (st.status==="draft"?"Draft":"Missing")+"</span></li>";
              }).join("")+"</ul>"+pagerHtml(missKey,students.length)+"</details>"
            : '<span class="completeness-muted">None</span>';
          return '<tr><td><b>'+esc(row.subject_name)+'</b></td>'+
            '<td>'+esc(row.class_name||"All classes")+'</td>'+
            '<td><b>'+esc(row.teacher_name||"Teacher")+'</b>'+
              (row.teacher_email?'<div class="completeness-muted">'+esc(row.teacher_email)+"</div>":"")+'</td>'+
            '<td>'+num(row.expected)+'</td><td>'+num(row.draft)+'</td>'+
            '<td>'+num(row.submitted)+'</td><td>'+num(row.published)+'</td>'+
            '<td>'+num(row.missing)+'</td>'+
            '<td class="completeness-progress-cell">'+
              progressBar(row.complete_percent,row.subject_name+" complete")+'</td>'+
            '<td>'+statusTag(row.status||"Incomplete")+'</td>'+
            '<td>'+details+'</td></tr>';
        }).join("")+"</tbody></table></div>"+pagerHtml("completeness",shownRows.length);
    }
    box.innerHTML=banner+
      '<div class="completeness-summary">'+cards.map(function(i){
        return '<div class="card completeness-stat"><div class="stat">'+esc(i[1])+
          '</div><div class="sans">'+esc(i[0])+"</div></div>";
      }).join("")+"</div>"+
      '<div class="completeness-overall"><div><b>Overall submission progress</b>'+
      '<span>'+(submitted+published)+" of "+expected+" expected score(s) submitted or published</span></div>"+
      progressBar(summary.complete_percent,"Overall complete")+"</div>"+
      table;
    pagerBind(box,"completeness",function(){renderCompleteness(completeness||data);});
    Array.prototype.forEach.call(box.querySelectorAll("[data-pager]"),function(b){
      var key=b.getAttribute("data-pager");
      if(key==="completeness") return;
      b.addEventListener("click",function(){
        if(b.disabled) return;
        pagerPages[key]=parseInt(b.getAttribute("data-pager-page"),10)||1;
        renderCompleteness(completeness||data);
        var det=box.querySelectorAll(".completeness-details");
        Array.prototype.forEach.call(det,function(d){d.open=true;});
      });
    });
  }
  function loadCompleteness(){
    var sel=selection();
    var key=selectionKey(sel);
    var loadId=++completenessLoadId;
    var box=document.getElementById("pub-completeness");
    if(box) box.innerHTML=emptyBox("Loading score submission status...");
    return sb.rpc("results_completeness",{
      p_session_name:sel.session,
      p_term_name:sel.term,
      p_class_name:sel.className
    }).then(function(r){
      if(loadId!==completenessLoadId) return null;
      box=document.getElementById("pub-completeness");
      if(r.error){
        completeness=null;
        completenessKey=key;
        completenessError=r.error;
        if(box) box.innerHTML=emptyBox(setupMissing(r.error)
          ? "Score submission status is not switched on yet. Run migration 016 in Supabase, then refresh."
          : "Score submission status could not be loaded. "+(r.error.message||""));
        return null;
      }
      completeness=r.data||{summary:{},rows:[]};
      completenessKey=key;
      completenessError=null;
      renderCompleteness(completeness);
      return completeness;
    },function(err){
      if(loadId!==completenessLoadId) return null;
      completeness=null;
      completenessKey=key;
      completenessError=err;
      box=document.getElementById("pub-completeness");
      if(box) box.innerHTML=emptyBox(setupMissing(err)
        ? "Score submission status is not switched on yet. Run migration 016 in Supabase, then refresh."
        : "Score submission status could not be loaded. "+((err&&err.message)||""));
      return null;
    });
  }
  function loadCounts(){
    var q=sb.from("student_scores").select("status")
      .eq("session_name",val("pub-session")).eq("term_name",val("pub-term")).limit(5000);
    if(val("pub-class")) q=q.eq("class_name",val("pub-class"));
    q.then(function(r){
      var box=document.getElementById("pub-counts"); if(!box) return;
      if(r.error){
        box.innerHTML=setupMissing(r.error)
          ? emptyBox("Result publishing is being set up. Please try again after the school runs the latest update (migration 012).")
          : emptyBox("Score counts could not be loaded.");
        return;
      }
      var counts={draft:0,submitted:0,published:0};
      (r.data||[]).forEach(function(row){if(counts[row.status]!=null)counts[row.status]++;});
      box.innerHTML='<div class="grid">'+
        [["Draft scores",counts.draft],["Submitted, ready to publish",counts.submitted],
         ["Already published",counts.published]].map(function(i){
          return '<div class="card"><div class="stat">'+esc(i[1])+'</div><div class="sans">'+esc(i[0])+"</div></div>";
        }).join("")+"</div>";
    });
  }
  function refreshAll(){
    pagerReset("completeness");
    loadCounts();
    return loadCompleteness();
  }
  ["pub-session","pub-term","pub-class"].forEach(function(id){
    document.getElementById(id).addEventListener("change",refreshAll);
  });
  document.getElementById("completeness-refresh").addEventListener("click",refreshAll);
  document.getElementById("completeness-search").addEventListener("input",function(){
    pagerReset("completeness");
    if(completeness) renderCompleteness(completeness);
  });

  function publishWarning(sel,data){
    if(!data){
      return "Score submission status could not be checked"+
        (completenessError&&setupMissing(completenessError)
          ? " because migration 016 has not been run yet"
          : "")+
        ".\n\nPublish submitted results for "+sel.session+", "+sel.term+
        (sel.className?", "+sel.className:"")+" anyway?";
    }
    var rows=data.rows||[];
    var summary=data.summary||{};
    var incomplete=rows.filter(function(row){return row.status!=="Complete";});
    if(!incomplete.length&&num(summary.expected)>0){
      return "All expected scores are in for "+sel.session+", "+sel.term+
        (sel.className?", "+sel.className:"")+
        ".\n\nPublish submitted results now? Students will be able to check them with a PIN.";
    }
    var lines=incomplete.slice(0,12).map(function(row){
      var bits=[];
      if(num(row.missing)) bits.push(num(row.missing)+" missing");
      if(num(row.draft)) bits.push(num(row.draft)+" draft");
      if(num(row.expected)===0) bits.push("no expected students found");
      return "- "+row.subject_name+" ("+(row.class_name||"All classes")+") - "+
        (row.teacher_name||"Teacher")+": "+
        (bits.length?bits.join(", "):row.status);
    });
    if(incomplete.length>12){
      lines.push("- And "+(incomplete.length-12)+" more incomplete assignment(s).");
    }
    if(!rows.length){
      lines.push("- No teacher subject assignments found for this selection.");
    }
    return "WARNING: Score submission is not complete for "+sel.session+", "+sel.term+
      (sel.className?", "+sel.className:"")+".\n\n"+
      lines.join("\n")+
      "\n\nTotal incomplete student scores: "+num(summary.incomplete)+
      " (draft or missing).\n\nPublish the submitted results anyway?";
  }

  document.getElementById("pub-btn").addEventListener("click",function(){
    var btn=this;
    var sel=selection();
    btn.disabled=true;
    var ready=(completenessKey===selectionKey(sel))
      ? Promise.resolve(completeness)
      : loadCompleteness();
    ready.then(function(data){
      if(!confirm(publishWarning(sel,data))){
        btn.disabled=false;
        return;
      }
      sb.rpc("publish_results",{
        p_session_name:sel.session, p_term_name:sel.term,
        p_class_name:sel.className
      }).then(function(r){
        btn.disabled=false;
        if(r.error){
          showPublishResult({status:"failed",session:sel.session,term:sel.term,className:sel.className,
            error:setupMissing(r.error)
              ? "Result publishing is not switched on yet. Run migration 012 in Supabase."
              : "Could not publish results. "+(r.error.message||"")});
          return;
        }
        var d=r.data||{};
        showPublishResult({status:"success",session:sel.session,term:sel.term,className:sel.className,
          published:d.published||0,students:d.students||0,
          skipped:d.skipped_no_admission_number||0,error:""});
      },function(err){
        btn.disabled=false;
        showPublishResult({status:"failed",session:sel.session,term:sel.term,className:sel.className,
          error:setupMissing(err)
            ? "Result publishing is not switched on yet. Run migration 012 in Supabase."
            : "Could not publish results. "+((err&&err.message)||"")});
      });
    },function(){
      btn.disabled=false;
    });
  });
  dashSettings().then(function(s){
    if(s.current_session) document.getElementById("pub-session").value=s.current_session;
    if(s.current_term) document.getElementById("pub-term").value=s.current_term;
    refreshAll();
  });
}

/* ----- admin school settings ----- */
function pageSchoolSettings(){
  portalChrome("settings",
    '<h2 class="sans">School Settings</h2><div id="settings-msg"></div>'+
    '<div class="card"><p class="sans">Bank details saved here show on every student and parent Fees page. '+
    'For online payment, paste only the Paystack <b>public</b> key. Never paste the secret key here.</p>'+
    '<form id="settings-form"><div class="dash-grid">'+
    '<label>Bank name<input id="set-bank" maxlength="120"></label>'+
    '<label>Account number<input id="set-acct" maxlength="30"></label>'+
    '<label>Account name<input id="set-acct-name" maxlength="160"></label>'+
    '<label>Paystack public key<input id="set-paystack" maxlength="120" placeholder="pk_live_... or pk_test_..."></label>'+
    '<label>Current session<select id="set-session">'+sessionOptions(admissionSessions()[0])+'</select></label>'+
    '<label>Current term<select id="set-term">'+termOptions("First Term")+'</select></label>'+
    '</div><h3 style="margin-top:1.2rem">Mark Scheme (must total 100)</h3>'+
    '<p class="sans">Default: Exam 60 + CA 20 + Assignment 20 = 100. '+
    'Exam 60 + CA 40 + Assignment 40 would total 140, so the three maxima must always add up to exactly 100.</p>'+
    '<div class="dash-grid">'+
    '<label>CA maximum<input id="set-ca-max" type="number" min="0" max="100" step="0.5" required></label>'+
    '<label>Assignment maximum<input id="set-assignment-max" type="number" min="0" max="100" step="0.5" required></label>'+
    '<label>Exam maximum<input id="set-exam-max" type="number" min="0" max="100" step="0.5" required></label>'+
    '<label>Scheme total<input id="set-scheme-total" readonly tabindex="-1"></label>'+
    '</div><label class="subject-check" style="margin-top:1rem"><input type="checkbox" id="set-reg-open"> <span>Subject registration is open</span></label>'+
    '<p><button class="btn">Save Settings</button></p></form></div>');
  dashSettings().then(function(s){
    document.getElementById("set-bank").value=s.bank_name||"";
    document.getElementById("set-acct").value=s.bank_account_number||"";
    document.getElementById("set-acct-name").value=s.bank_account_name||"";
    document.getElementById("set-paystack").value=s.paystack_public_key||"";
    if(s.current_session) document.getElementById("set-session").value=s.current_session;
    if(s.current_term) document.getElementById("set-term").value=s.current_term;
    document.getElementById("set-reg-open").checked=s.subject_registration_open!==false;
    document.getElementById("set-ca-max").value=s.ca_max!=null?s.ca_max:20;
    document.getElementById("set-assignment-max").value=s.assignment_max!=null?s.assignment_max:20;
    document.getElementById("set-exam-max").value=s.exam_max!=null?s.exam_max:60;
    paintSchemeTotal();
  });
  function paintSchemeTotal(){
    var total=(parseFloat(val("set-ca-max"))||0)+(parseFloat(val("set-assignment-max"))||0)+
      (parseFloat(val("set-exam-max"))||0);
    var el=document.getElementById("set-scheme-total");
    if(el) el.value=total+" / 100"+(total===100?"":"  (must be 100)");
    return total;
  }
  ["set-ca-max","set-assignment-max","set-exam-max"].forEach(function(id){
    document.getElementById(id).addEventListener("input",paintSchemeTotal);
  });
  document.getElementById("settings-form").addEventListener("submit",function(e){
    e.preventDefault();
    var key=val("set-paystack");
    if(key&&/^sk_/.test(key)){
      dashMsg("settings-msg","That looks like a Paystack secret key. Paste only the public key (pk_...).");
      return;
    }
    if(paintSchemeTotal()!==100){
      dashMsg("settings-msg","Mark scheme must total exactly 100. CA + Assignment + Exam is currently "+paintSchemeTotal()+".");
      return;
    }
    sb.from("school_settings").update({
      ca_max:parseFloat(val("set-ca-max")),
      assignment_max:parseFloat(val("set-assignment-max")),
      exam_max:parseFloat(val("set-exam-max")),
      bank_name:val("set-bank")||null,
      bank_account_number:val("set-acct")||null,
      bank_account_name:val("set-acct-name")||null,
      paystack_public_key:key||null,
      current_session:val("set-session"),
      current_term:val("set-term"),
      subject_registration_open:document.getElementById("set-reg-open").checked,
      updated_at:new Date().toISOString()
    }).eq("id",1).then(function(r){
      if(r.error&&/ca_max|assignment_max|exam_max|schema cache/i.test(r.error.message||"")){
        dashMsg("settings-msg","Mark scheme is not switched on yet. Run migration 012 in Supabase, then save settings again.");
        return;
      }
      if(r.error){dashMsg("settings-msg","Could not save settings. "+(r.error.message||""));return;}
      dashMsg("settings-msg","Settings saved. They now show on all dashboards.",true);
    });
  });
}

function portalPage(section){
  if(!configured) return setupScreen();
  if(!state.user) return go("portal-gateway");
  var role=primaryRole();
  if(!role){
    var wanted=state.user.user_metadata&&state.user.user_metadata.requested_role;
    portalChrome("dashboard",'<h2 class="sans">Account Pending</h2><div class="msg info">'+(wanted?'You registered as a '+esc(wanted)+'. Your role is being assigned. If this message stays, please contact the school office so the Super Admin can complete your account setup.':'Your account has no role yet. The school Super Admin must assign your role before you can use the portal.')+'</div>');
    return;
  }
  section=section||"dashboard";
  var allowed=section==="fees-submitted"||section==="subjects-registered"||section==="subject-assigned"||section==="scores-submitted"||section==="results-published"||(PORTAL_NAV[role]||[]).some(function(n){return n[0]===section;});
  if(!allowed) section="dashboard";

  if(section==="dashboard"){
    var cards = isAdmin() ? [["Students","students"],["Teachers","teachers"],["Classes","classes"],["Admission enquiries","apps"]]
      : role==="teacher" ? [["My subject assignments","assign"],["Announcements","ann"]]
      : [["Announcements","ann"],["Upcoming events","ev"]];
    portalChrome(section,'<h2 class="sans">Welcome'+(state.profile?", "+esc(state.profile.full_name.split(" ")[0]):"")+'</h2>'+
      '<p class="sans">'+esc(SCHOOL.name)+' · '+esc(SCHOOL.motto)+'</p>'+
      (hasRole("student")&&!isAdmin()?'<div class="card" id="student-admission-number" style="margin-bottom:1rem">'+admissionNumberHtml((state.user.user_metadata||{}).admission_number||null)+'</div>':"")+
      statCards(cards)+
      '<div id="dash-ann">'+emptyBox("No announcements yet.")+'</div>');
    if(isAdmin()){fillCount("students","students");fillCount("user_roles","teachers",function(q){return q.eq("role","teacher");});
      fillCount("classes","classes");fillCount("admission_applications","apps",function(q){return q.eq("status","new");});}
    if(role==="teacher") fillCount("teacher_subjects","assign",function(q){return q.eq("teacher_user_id",state.user.id);});
    fillCount("announcements","ann"); fillCount("events","ev");
    if(hasRole("student")&&!isAdmin()) loadStudentAdmissionNumber("student-admission-number");
    loadAnnouncements("dash-ann");
    return;
  }
  if(section==="codes") return pageCodes();
  if(section==="admins") return pageAdmins();
  if(section==="announcements"){
    portalChrome(section,'<h2 class="sans">Announcements</h2>'+
      (isAdmin()?'<div class="card"><h3 id="ann-form-title">New Announcement</h3><div id="ann-msg"></div><form id="ann-form"><input type="hidden" id="ann-id"><label>Title</label><input id="ann-title" required maxlength="160"><label>Message</label><textarea id="ann-body" rows="4" required maxlength="4000"></textarea><label>Audience</label><select id="ann-aud"><option value="all">Everyone</option><option value="students">Students</option><option value="parents">Parents</option><option value="teachers">Teachers</option></select><label>Status</label><select id="ann-status"><option value="published">Published</option><option value="draft">Draft</option><option value="archived">Archived</option></select><p style="display:flex;gap:.6rem;flex-wrap:wrap"><button class="btn" id="ann-submit">Publish</button><button class="btn alt" type="button" id="ann-cancel" style="display:none">Cancel edit</button></p></form></div>':"")+
      '<label for="ann-search" style="margin-top:1rem">Search announcements</label>'+
      '<input id="ann-search" type="search" placeholder="Title, message, audience or status" autocomplete="off">'+
      '<div id="ann-list" style="margin-top:1rem">'+emptyBox("Loading...")+"</div>");
    loadAnnouncements("ann-list",isAdmin());

    if(isAdmin()){
      var resetAnn=function(){document.getElementById("ann-form").reset();document.getElementById("ann-id").value="";document.getElementById("ann-form-title").textContent="New Announcement";document.getElementById("ann-submit").textContent="Publish";document.getElementById("ann-cancel").style.display="none";};
      document.getElementById("ann-cancel").addEventListener("click",resetAnn);
      document.getElementById("ann-form").addEventListener("submit",function(e){
        e.preventDefault();
        var id=val("ann-id");
        var payload={title:val("ann-title"),body:val("ann-body"),audience:val("ann-aud"),status:val("ann-status")};
        var q=id?sb.from("announcements").update(payload).eq("id",id)
                :sb.from("announcements").insert(Object.assign({author_id:state.user.id},payload));
        q.then(function(r){
          document.getElementById("ann-msg").innerHTML=r.error?'<div class="msg err">Could not save announcement.</div>':'<div class="msg ok">Announcement '+(id?"updated":"published")+'.</div>';
          if(!r.error){resetAnn();loadAnnouncements("ann-list",true);}
        });
      });
    }
    return;
  }
  if(section==="events-admin") return pageEventsAdmin();
  if(section==="admissions-admin"){
    portalChrome(section,'<h2 class="sans">Admission Enquiries</h2>'+
      '<label for="apps-search">Search admissions</label>'+
      '<input id="apps-search" type="search" placeholder="Student, guardian, class, phone or reference" autocomplete="off">'+
      '<div id="apps" style="margin-top:1rem">'+emptyBox("Loading...")+"</div>");
    var appRows=[]; pagerReset("admissions-admin");
    var renderApps=function(){
      var el=document.getElementById("apps"); if(!el) return;
      if(!appRows.length){el.innerHTML=emptyBox("No admission enquiries yet.");return;}
      var shown=appRows.filter(function(a){
        return searchMatch(val("apps-search"),[a.application_reference,
          a.guardian_name,a.phone,a.email,a.child_name,
          a.preferred_class||a.class_applying,a.science_or_arts,
          a.academic_session,a.term,a.status,(a.created_at||"").slice(0,10)]);});
      if(!shown.length){el.innerHTML=emptyBox("No admission enquiries match that search.");return;}
      el.innerHTML='<div class="tablewrap"><table><thead><tr><th>Date</th><th>Reference</th><th>Guardian</th><th>Phone</th><th>Student</th><th>Class</th><th>Science or Arts</th><th>Session / Term</th><th>Passport</th><th>Status</th></tr></thead><tbody>'+
        pagerSlice("admissions-admin",shown).map(function(a){return "<tr><td>"+esc((a.created_at||"").slice(0,10))+"</td><td>"+esc(a.application_reference||"")+"</td><td>"+esc(a.guardian_name)+"</td><td>"+esc(a.phone)+"</td><td>"+esc(a.child_name)+"</td><td>"+esc(a.preferred_class||a.class_applying)+"</td><td>"+esc(a.science_or_arts||"")+"</td><td>"+esc([a.academic_session,a.term].filter(Boolean).join(" / "))+"</td><td>"+(a.passport_path?'<button type="button" class="btn small alt adm-passport-view" data-path="'+esc(a.passport_path)+'">View</button>':"")+"</td><td>"+esc(a.status)+"</td></tr>";}).join("")+"</tbody></table></div>"+pagerHtml("admissions-admin",shown.length);
      pagerBind(el,"admissions-admin",renderApps);
      el.querySelectorAll(".adm-passport-view").forEach(function(btn){
        btn.addEventListener("click",function(){
          sb.storage.from("student-documents").createSignedUrl(btn.getAttribute("data-path"),600).then(function(r2){
            if(r2.data&&r2.data.signedUrl) window.open(r2.data.signedUrl,"_blank","noopener");
            else alert("Could not open the passport photograph.");
          });
        });
      });
    };
    document.getElementById("apps-search").addEventListener("input",function(){
      pagerReset("admissions-admin"); renderApps();
    });
    sb.from("admission_applications").select("*").order("created_at",{ascending:false}).limit(1000).then(function(r){
      appRows=r.data||[]; renderApps();
    });
    return;
  }
  if(section==="students"&&isAdmin()) return pageAdminStudents();
  if(section==="teachers"&&isAdmin()) return pageAdminTeachers();
  if(section==="subject-assigned"&&isAdmin()) return pageSubjectAssigned();
  if(section==="my-classes") return pageMyClasses();
  if(section==="scores"&&(hasRole("teacher")||isAdmin())) return pageEnterScores();
  if(section==="scores-submitted"&&(hasRole("teacher")||isAdmin())) return pageScoresSubmitted();
  if(section==="results-admin"&&isAdmin()) return pageResultsAdmin();
  if(section==="results-published"&&isAdmin()) return pageResultsPublished();
  if(section==="classes"&&isAdmin()) return pageClassesSubjects();
  if(section==="profile") return pageProfile();
  if(section==="my-review") return pageMyReview();
  if(section==="reviews-admin") return pageReviewsAdmin();
  if(section==="my-results"||section==="child-results") return pageMyResults(section);
  if(section==="my-attendance") return pageMyAttendance(section);
  if(section==="fees") return pageFees();
  if(section==="fees-submitted") return pageReceiptSubmitted();
  if(section==="payments-admin"&&isAdmin()) return pagePaymentsAdmin();
  if(section==="resources") return pageResources();
  if(section==="online-classes") return pageOnlineClasses();
  if(section==="subject-registration") return pageSubjectRegistration();
  if(section==="subjects-registered") return pageSubjectsRegistered();
  if(section==="settings"&&isAdmin()) return pageSchoolSettings();
  if(section==="audit"&&isSuper()){
    portalChrome(section,'<h2 class="sans">Audit Logs</h2>'+
      '<label for="audit-search">Search audit logs</label>'+
      '<input id="audit-search" type="search" placeholder="Action, entity or reference" autocomplete="off">'+
      '<div id="audit-list" style="margin-top:1rem">'+emptyBox("Loading...")+"</div>");
    var auditRows=[]; pagerReset("audit-logs");
    var renderAudit=function(){
      var el=document.getElementById("audit-list"); if(!el) return;
      if(!auditRows.length){el.innerHTML=emptyBox("No audit activity yet.");return;}
      var shown=auditRows.filter(function(a){
        return searchMatch(val("audit-search"),[a.action,a.entity,a.entity_id,
          (a.created_at||"").slice(0,10)]);});
      if(!shown.length){el.innerHTML=emptyBox("No audit activity matches that search.");return;}
      el.innerHTML='<div class="tablewrap"><table><thead><tr><th>Date</th><th>Action</th><th>Entity</th><th>Reference</th></tr></thead><tbody>'+
        pagerSlice("audit-logs",shown).map(function(a){
          return "<tr><td>"+esc((a.created_at||"").replace("T"," ").slice(0,16))+"</td><td>"+esc(a.action)+"</td><td>"+esc(a.entity||"")+"</td><td>"+esc(a.entity_id||"")+"</td></tr>";
        }).join("")+"</tbody></table></div>"+pagerHtml("audit-logs",shown.length);
      pagerBind(el,"audit-logs",renderAudit);
    };
    document.getElementById("audit-search").addEventListener("input",function(){
      pagerReset("audit-logs"); renderAudit();
    });
    sb.from("audit_logs").select("id,action,entity,entity_id,created_at")
      .order("created_at",{ascending:false}).limit(1000).then(function(r){
        var el=document.getElementById("audit-list"); if(!el) return;
        if(r.error){el.innerHTML=emptyBox("Audit logs could not be loaded.");return;}
        auditRows=r.data||[]; renderAudit();
      });
    return;
  }
  // Remaining sections: honest placeholder, data model already in SQL.
  var titles={"attendance":"Attendance","results-admin":"Results Administration","content":"Website Content","my-classes":"My Classes","scores":"Enter Scores","timetable":"Timetable","my-attendance":"Attendance","settings":"School Settings","audit":"Audit Logs"};
  portalChrome(section,'<h2 class="sans">'+esc(titles[section]||section)+'</h2>'+
    emptyBox("This module is part of the next build phase. Its database tables and security rules are already in supabase/migrations/001_init.sql."));
}

/* ---------- parent: write a review + profile picture ---------- */
function pageMyReview(){
  var name=(state.profile&&state.profile.full_name)||"";
  var avatar=state.profile&&state.profile.avatar_url;
  portalChrome("my-review",
    '<h2 class="sans">Write a Review</h2>'+
    '<p class="sans">Your review appears in the What Parents Say section on the homepage, with your profile picture, name and star rating. You can edit or delete it any time.</p>'+
    avatarCardHtml(name,avatar)+
    '<div class="card"><h3 id="review-form-title">Your Review</h3><div id="review-msg"></div>'+
    '<form id="review-form"><label>Your rating</label>'+
    '<div class="star-pick" role="radiogroup" aria-label="Star rating">'+
    [1,2,3,4,5].map(function(n){return '<button type="button" class="star-btn" data-stars="'+n+'" role="radio" aria-checked="false" aria-label="'+n+' star'+(n>1?"s":"")+'">&#9733;</button>';}).join("")+
    '</div><label for="review-body">What would you like to say about QRC?</label>'+
    '<textarea id="review-body" rows="4" maxlength="1000" required placeholder="The school is a very nice school..."></textarea>'+
    '<p style="display:flex;gap:.6rem;flex-wrap:wrap"><button class="btn" type="submit" id="review-submit">Publish Review</button>'+
    '<button class="btn alt" type="button" id="review-delete" style="display:none">Delete My Review</button></p></form></div>');
  var rating=5, existing=null;
  function paintStars(){
    Array.prototype.forEach.call(document.querySelectorAll(".star-btn"),function(b){
      var on=parseInt(b.getAttribute("data-stars"),10)<=rating;
      b.classList.toggle("on",on); b.setAttribute("aria-checked",parseInt(b.getAttribute("data-stars"),10)===rating?"true":"false");
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll(".star-btn"),function(b){
    b.addEventListener("click",function(){rating=parseInt(b.getAttribute("data-stars"),10);paintStars();});
  });
  paintStars();
  sb.from("parent_reviews").select("*").eq("parent_id",state.user.id).maybeSingle().then(function(r){
    if(r.error){
      document.getElementById("review-msg").innerHTML='<div class="msg info">Reviews are being set up. Please try again after the school runs the latest update.</div>';
      return;
    }
    if(r.data){
      existing=r.data; rating=r.data.rating||5; paintStars();
      document.getElementById("review-body").value=r.data.body||"";
      document.getElementById("review-form-title").textContent="Edit Your Review";
      document.getElementById("review-submit").textContent="Update Review";
      document.getElementById("review-delete").style.display="";
      if(r.data.status==="hidden")
        document.getElementById("review-msg").innerHTML='<div class="msg info">Your review is currently hidden by the school office. Contact the office if you have questions.</div>';
    }
  });
  setupAvatarUpload(name,"It will show beside your review.");
  document.getElementById("review-form").addEventListener("submit",function(e){
    e.preventDefault();
    var msg=document.getElementById("review-msg"), body=val("review-body");
    if(body.length<3){msg.innerHTML='<div class="msg err">Please write a little more.</div>';return;}
    var payload={parent_id:state.user.id,reviewer_name:name||"QRC Parent",
      avatar_url:(state.profile&&state.profile.avatar_url)||null,rating:rating,body:body};
    var q=existing?sb.from("parent_reviews").update(payload).eq("parent_id",state.user.id)
                  :sb.from("parent_reviews").insert(payload);
    q.then(function(r){
      if(r.error){msg.innerHTML='<div class="msg err">Could not save your review. Please try again.</div>';return;}
      msg.innerHTML='<div class="msg ok">Thank you. Your review is now '+(existing?"updated":"published")+' on the homepage.</div>';
      if(!existing){existing={};document.getElementById("review-form-title").textContent="Edit Your Review";
        document.getElementById("review-submit").textContent="Update Review";
        document.getElementById("review-delete").style.display="";}
    });
  });
  document.getElementById("review-delete").addEventListener("click",function(){
    if(!window.confirm("Delete your review from the homepage?")) return;
    sb.from("parent_reviews").delete().eq("parent_id",state.user.id).then(function(r){
      var msg=document.getElementById("review-msg");
      if(r.error){msg.innerHTML='<div class="msg err">Could not delete your review.</div>';return;}
      existing=null; document.getElementById("review-body").value=""; rating=5; paintStars();
      document.getElementById("review-form-title").textContent="Your Review";
      document.getElementById("review-submit").textContent="Publish Review";
      document.getElementById("review-delete").style.display="none";
      msg.innerHTML='<div class="msg ok">Your review has been deleted.</div>';
    });
  });
}
/* ---------- admin: moderate parent reviews ---------- */
function pageReviewsAdmin(){
  portalChrome("reviews-admin",'<h2 class="sans">Parent Reviews</h2>'+
    '<p class="sans">Reviews parents publish on the homepage. Hide one to take it off the homepage without deleting it.</p>'+
    '<div id="reviews-admin-list">'+emptyBox("Loading...")+'</div>');
  var reviewRows=[];
  pagerReset("reviews-admin");
  function renderReviews(){
      var el=document.getElementById("reviews-admin-list"); if(!el) return;
      if(!reviewRows.length){el.innerHTML=emptyBox("No parent reviews yet.");return;}
      el.innerHTML=pagerSlice("reviews-admin",reviewRows).map(function(rev){
        return '<article class="card" style="margin-bottom:.8rem"><div class="review-person">'+
          avatarHtml(rev.avatar_url,rev.reviewer_name)+
          '<span><b>'+esc(rev.reviewer_name||"QRC Parent")+'</b><small>Parent · '+esc(rev.status)+' · '+esc((rev.created_at||"").slice(0,10))+'</small></span></div>'+
          starsHtml(rev.rating)+'<p>'+esc(rev.body)+'</p>'+
          '<p style="display:flex;gap:.6rem;flex-wrap:wrap;margin-bottom:0">'+
          '<button class="btn small" data-rev-toggle="'+esc(rev.id)+'" data-rev-status="'+esc(rev.status)+'">'+(rev.status==="published"?"Hide":"Publish")+'</button>'+
          '<button class="btn small alt" data-rev-del="'+esc(rev.id)+'">Delete</button></p></article>';
      }).join("")+pagerHtml("reviews-admin",reviewRows.length);
      pagerBind(el,"reviews-admin",renderReviews);
      Array.prototype.forEach.call(el.querySelectorAll("[data-rev-toggle]"),function(b){
        b.addEventListener("click",function(){
          var next=b.getAttribute("data-rev-status")==="published"?"hidden":"published";
          sb.from("parent_reviews").update({status:next}).eq("id",b.getAttribute("data-rev-toggle")).then(load);
        });
      });
      Array.prototype.forEach.call(el.querySelectorAll("[data-rev-del]"),function(b){
        b.addEventListener("click",function(){
          if(!window.confirm("Delete this parent review permanently?")) return;
          sb.from("parent_reviews").delete().eq("id",b.getAttribute("data-rev-del")).then(load);
        });
      });
  }
  function load(){
    sb.from("parent_reviews").select("*").order("created_at",{ascending:false}).limit(1000).then(function(r){
      var el=document.getElementById("reviews-admin-list"); if(!el) return;
      if(r.error){el.innerHTML=emptyBox("Parent reviews are being set up. Run migration 004_parent_reviews.sql, then reload.");return;}
      reviewRows=r.data||[]; renderReviews();
    });
  }
  load();
}

function loadAnnouncements(id,adminMode){
  var key="announcements-"+id;
  pagerReset(key);
  var rows=[];
  function renderAnnouncements(){
    var el=document.getElementById(id); if(!el) return;
    if(!rows.length){el.innerHTML=emptyBox("No announcements yet.");return;}
    var shown=rows.filter(function(a){
      return searchMatch(val("ann-search"),[a.title,a.body,a.audience,a.status,
        (a.created_at||"").slice(0,10)]);});
    if(!shown.length){el.innerHTML=emptyBox("No announcements match that search.");return;}
    el.innerHTML=pagerSlice(key,shown).map(function(a){
      return '<article class="card" style="margin-bottom:.8rem"><span class="tag rose">'+esc(a.audience)+'</span>'+(adminMode?' <span class="tag">'+esc(a.status)+'</span>':"")+'<h3>'+esc(a.title)+'</h3><p>'+esc(a.body)+'</p><small>'+esc((a.created_at||"").slice(0,10))+"</small>"+
      (adminMode?'<p style="display:flex;gap:.6rem;flex-wrap:wrap;margin-bottom:0"><button class="btn small" data-ann-edit="'+esc(a.id)+'">Edit</button><button class="btn small alt" data-ann-del="'+esc(a.id)+'">Delete</button></p>':"")+"</article>";
    }).join("")+pagerHtml(key,shown.length);
    pagerBind(el,key,renderAnnouncements);
    if(adminMode){
      var byId={}; rows.forEach(function(a){byId[a.id]=a;});
      Array.prototype.forEach.call(el.querySelectorAll("[data-ann-edit]"),function(b){
        b.addEventListener("click",function(){
          var a=byId[b.getAttribute("data-ann-edit")]; if(!a) return;
          document.getElementById("ann-id").value=a.id;
          document.getElementById("ann-title").value=a.title||"";
          document.getElementById("ann-body").value=a.body||"";
          document.getElementById("ann-aud").value=a.audience||"all";
          document.getElementById("ann-status").value=a.status||"published";
          document.getElementById("ann-form-title").textContent="Edit Announcement";
          document.getElementById("ann-submit").textContent="Save changes";
          document.getElementById("ann-cancel").style.display="";
          window.scrollTo(0,0);
        });
      });
      Array.prototype.forEach.call(el.querySelectorAll("[data-ann-del]"),function(b){
        b.addEventListener("click",function(){
          var a=byId[b.getAttribute("data-ann-del")];
          if(!confirm('Delete announcement "'+(a?a.title:"")+'"? This cannot be undone.')) return;
          sb.from("announcements").delete().eq("id",b.getAttribute("data-ann-del")).then(function(res){
            var msg=document.getElementById("ann-msg");
            if(msg) msg.innerHTML=res.error?'<div class="msg err">Could not delete announcement.</div>':'<div class="msg ok">Announcement deleted.</div>';
            if(!res.error) loadAnnouncements(id,true);
          });
        });
      });
    }
  }
  var annSearch=document.getElementById("ann-search");
  if(annSearch&&!annSearch.dataset.bound){
    annSearch.dataset.bound="1";
    annSearch.addEventListener("input",function(){
      pagerReset(key); renderAnnouncements();
    });
  }
  var q=sb.from("announcements").select("id,title,body,audience,status,created_at").order("created_at",{ascending:false}).limit(1000);
  if(!adminMode) q=q.eq("status","published");
  q.then(function(r){
    var el=document.getElementById(id); if(!el) return;
    if(r.error){el.innerHTML=emptyBox("Announcements could not be loaded.");return;}
    rows=r.data||[]; renderAnnouncements();
  });
}
function toLocalInput(iso){
  if(!iso) return "";
  var d=new Date(iso); if(isNaN(d)) return "";
  function pad(n){return (n<10?"0":"")+n;}
  return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())+"T"+pad(d.getHours())+":"+pad(d.getMinutes());
}
function pageEventsAdmin(){
  if(!isAdmin()){portalChrome("dashboard",emptyBox("Events management is for admins only."));return;}
  portalChrome("events-admin",'<h2 class="sans">Events</h2>'+
    '<div class="card"><h3 id="ev-form-title">New Event</h3><div id="ev-msg"></div><form id="ev-form"><input type="hidden" id="ev-id">'+
    '<label>Title</label><input id="ev-title" required maxlength="160">'+
    '<label>Description</label><textarea id="ev-desc" rows="3" maxlength="2000"></textarea>'+
    '<label>Date and time</label><input id="ev-starts" type="datetime-local" required>'+
    '<label>Venue</label><input id="ev-venue" maxlength="160" placeholder="e.g. School hall">'+
    '<label style="display:flex;gap:.5rem;align-items:center"><input id="ev-public" type="checkbox" checked style="width:auto"> Show on public website</label>'+
    '<p style="display:flex;gap:.6rem;flex-wrap:wrap"><button class="btn" id="ev-submit">Add Event</button><button class="btn alt" type="button" id="ev-cancel" style="display:none">Cancel edit</button></p></form></div>'+
    '<label for="ev-search" style="margin-top:1rem">Search events</label>'+
    '<input id="ev-search" type="search" placeholder="Title, venue or description" autocomplete="off">'+
    '<div id="ev-list" style="margin-top:1rem">'+emptyBox("Loading...")+"</div>");
  function resetEv(){document.getElementById("ev-form").reset();document.getElementById("ev-id").value="";document.getElementById("ev-public").checked=true;document.getElementById("ev-form-title").textContent="New Event";document.getElementById("ev-submit").textContent="Add Event";document.getElementById("ev-cancel").style.display="none";}
  var eventRows=[];
  pagerReset("events-admin");
  function renderEvents(){
      var el=document.getElementById("ev-list"); if(!el) return;
      if(!eventRows.length){el.innerHTML=emptyBox("No events yet.");return;}
      var shown=eventRows.filter(function(ev){
        return searchMatch(val("ev-search"),[ev.title,ev.description,ev.venue,
          ev.is_public?"Public":"Hidden",(ev.starts_at||"").slice(0,10)]);});
      if(!shown.length){el.innerHTML=emptyBox("No events match that search.");return;}
      el.innerHTML=pagerSlice("events-admin",shown).map(function(ev){
        var when=ev.starts_at?new Date(ev.starts_at).toLocaleString("en-NG",{dateStyle:"medium",timeStyle:"short"}):"";
        return '<article class="card" style="margin-bottom:.8rem"><span class="tag">'+esc(when)+'</span>'+(ev.is_public?' <span class="tag rose">Public</span>':' <span class="tag">Hidden</span>')+'<h3>'+esc(ev.title)+'</h3><p>'+esc(ev.description||"")+'</p><small>'+esc(ev.venue||"")+'</small>'+
        '<p style="display:flex;gap:.6rem;flex-wrap:wrap;margin-bottom:0"><button class="btn small" data-ev-edit="'+esc(ev.id)+'">Edit</button><button class="btn small alt" data-ev-del="'+esc(ev.id)+'">Delete</button></p></article>';
      }).join("")+pagerHtml("events-admin",shown.length);
      pagerBind(el,"events-admin",renderEvents);
      var byId={}; eventRows.forEach(function(ev){byId[ev.id]=ev;});
      Array.prototype.forEach.call(el.querySelectorAll("[data-ev-edit]"),function(b){
        b.addEventListener("click",function(){
          var ev=byId[b.getAttribute("data-ev-edit")]; if(!ev) return;
          document.getElementById("ev-id").value=ev.id;
          document.getElementById("ev-title").value=ev.title||"";
          document.getElementById("ev-desc").value=ev.description||"";
          document.getElementById("ev-starts").value=toLocalInput(ev.starts_at);
          document.getElementById("ev-venue").value=ev.venue||"";
          document.getElementById("ev-public").checked=!!ev.is_public;
          document.getElementById("ev-form-title").textContent="Edit Event";
          document.getElementById("ev-submit").textContent="Save changes";
          document.getElementById("ev-cancel").style.display="";
          window.scrollTo(0,0);
        });
      });
      Array.prototype.forEach.call(el.querySelectorAll("[data-ev-del]"),function(b){
        b.addEventListener("click",function(){
          var ev=byId[b.getAttribute("data-ev-del")];
          if(!confirm('Delete event "'+(ev?ev.title:"")+'"? This cannot be undone.')) return;
          sb.from("events").delete().eq("id",b.getAttribute("data-ev-del")).then(function(res){
            document.getElementById("ev-msg").innerHTML=res.error?'<div class="msg err">Could not delete event.</div>':'<div class="msg ok">Event deleted.</div>';
            if(!res.error) loadEvents();
          });
        });
      });
  }
  function loadEvents(){
    sb.from("events").select("id,title,description,starts_at,ends_at,venue,is_public,created_at").order("starts_at",{ascending:true}).limit(1000)
    .then(function(r){
      var el=document.getElementById("ev-list"); if(!el) return;
      if(r.error){el.innerHTML=emptyBox("Events could not be loaded.");return;}
      eventRows=r.data||[]; renderEvents();
    });
  }
  document.getElementById("ev-search").addEventListener("input",function(){
    pagerReset("events-admin"); renderEvents();
  });
  document.getElementById("ev-cancel").addEventListener("click",resetEv);
  document.getElementById("ev-form").addEventListener("submit",function(e){
    e.preventDefault();
    var id=val("ev-id");
    var payload={title:val("ev-title"),description:val("ev-desc")||null,starts_at:new Date(val("ev-starts")).toISOString(),venue:val("ev-venue")||null,is_public:document.getElementById("ev-public").checked};
    var q=id?sb.from("events").update(payload).eq("id",id)
            :sb.from("events").insert(Object.assign({created_by:state.user.id},payload));
    q.then(function(r){
      document.getElementById("ev-msg").innerHTML=r.error?'<div class="msg err">Could not save event.</div>':'<div class="msg ok">Event '+(id?"updated":"added")+'.</div>';
      if(!r.error){resetEv();loadEvents();}
    });
  });
  loadEvents();
}

/* Super Admin: admin accounts by email (migration 011 RPCs re-check
   the super_admin role server-side). Current admins show email, not
   user ID. Make Admin selects an existing user by email. Create Admin
   signs the new account up on a SECONDARY Supabase client with its own
   storage key, so the Super Admin stays signed in on the main client;
   then make_admin_by_email grants the role. */
function pageAdmins(){
  portalChrome("admins",'<h2 class="sans">Admin Accounts</h2>'+
  '<h3 class="sans">Current Admins</h3><div id="admin-list">'+emptyBox("Loading...")+"</div>"+
  '<div class="card"><h3>Make Admin</h3><p>Choose a registered user by email to give them the admin role.</p><div id="adm-msg"></div>'+
  '<form id="grant-form"><label>Search users<input id="grant-search" type="search" placeholder="Type a name or email to filter"></label>'+
  '<label>User email<select id="grant-email" required><option value="">Loading users...</option></select></label>'+
  '<p class="subject-pager-note" id="grant-users-note"></p>'+
  '<p><button class="btn" type="submit" id="grant-btn">Make Admin</button></p></form></div>'+
  '<div class="card"><h3>Create Admin Account</h3><p>Create a new admin login, then send the email and temporary password to the person. They should change the password after their first sign in.</p><div id="create-msg"></div>'+
  '<form id="create-form"><label>Full name<input id="create-name" required autocomplete="name"></label>'+
  '<label>Email<input id="create-email" type="email" required autocomplete="email"></label>'+
  '<label>Temporary password<input id="create-pass" required minlength="8" autocomplete="new-password"></label>'+
  '<p><button class="btn alt" type="button" id="create-gen">Generate Password</button> '+
  '<button class="btn" type="submit" id="create-btn">Create Admin Account</button></p></form>'+
  '<div id="create-out"></div></div>');
  var allUsers=[], adminRows=[], selectedGrantEmail="";
  pagerReset("admin-accounts");
  function setupNote(el){
    el.innerHTML='<div class="msg err">Admin accounts by email need the latest update (migration 011) run in Supabase first. Run qrc-admin-accounts.sql in the SQL Editor, then refresh this page.</div>';
  }
  function roleLabel(r){return r==="super_admin"?"Super Admin":"Admin";}
  function renderAdmins(){
      var el=document.getElementById("admin-list"); if(!el)return;
      if(!adminRows.length){el.innerHTML=emptyBox("No admins found.");return;}
      el.innerHTML='<div class="tablewrap"><table><thead><tr><th>Email</th><th>Name</th><th>Role</th><th>Since</th><th></th></tr></thead><tbody>'+
      pagerSlice("admin-accounts",adminRows).map(function(x){return "<tr><td>"+esc(x.email)+"</td><td>"+esc(x.full_name||"")+"</td><td>"+esc(roleLabel(x.role))+"</td><td>"+esc((x.created_at||"").slice(0,10))+"</td><td>"+
        (x.role==="admin"?'<button class="btn small alt" data-revoke="'+esc(x.email)+'">Remove Admin</button>':"")+"</td></tr>";}).join("")+"</tbody></table></div>"+pagerHtml("admin-accounts",adminRows.length);
      pagerBind(el,"admin-accounts",renderAdmins);
      Array.prototype.forEach.call(el.querySelectorAll("[data-revoke]"),function(b){
        b.addEventListener("click",function(){
          var email=b.getAttribute("data-revoke");
          if(!confirm("Remove admin role from "+email+"?"))return;
          b.disabled=true;
          sb.rpc("remove_admin_by_email",{p_email:email}).then(function(res){
            if(res.error) alert(res.error.message||"Could not remove admin.");
            refresh(); loadUsers();
          });
        });
      });
  }
  function refresh(){
    sb.rpc("list_admin_accounts").then(function(r){
      var el=document.getElementById("admin-list"); if(!el)return;
      if(r.error){setupNote(el);return;}
      adminRows=r.data||[]; renderAdmins();
    });
  }
  function renderUserOptions(){
    var sel=document.getElementById("grant-email"); if(!sel)return;
    var q=document.getElementById("grant-search").value||"";
    var list=allUsers.filter(function(u){
      var roles=u.roles||[];
      if(roles.indexOf("admin")>=0||roles.indexOf("super_admin")>=0) return false;
      return searchMatch(q,[u.email,u.full_name,(roles||[]).join(" ")]);
    });
    var shown=list.slice(0,PAGE_SIZE);
    var selected=list.filter(function(u){return u.email===selectedGrantEmail;})[0];
    if(selected&&shown.indexOf(selected)<0)
      shown=[selected].concat(shown.slice(0,PAGE_SIZE-1));
    sel.innerHTML=list.length?'<option value="">Select user email</option>'+shown.map(function(u){
      var roles=(u.roles||[]).join(", ");
      return '<option value="'+esc(u.email)+'">'+esc(u.email)+
        (u.full_name?" - "+esc(u.full_name):"")+(roles?" ("+esc(roles)+")":"")+"</option>";
    }).join(""):'<option value="">No matching users who are not already admin</option>';
    sel.value=selectedGrantEmail||"";
    var note=document.getElementById("grant-users-note");
    if(note) note.textContent=list.length>PAGE_SIZE
      ? "Showing "+shown.length+" of "+list.length+" users. Search by name or email to find the rest."
      : "";
  }
  function loadUsers(){
    sb.rpc("list_users_for_admin").then(function(r){
      var sel=document.getElementById("grant-email"); if(!sel)return;
      if(r.error){sel.innerHTML='<option value="">Run migration 011 first</option>';return;}
      allUsers=r.data||[]; renderUserOptions();
    });
  }
  refresh(); loadUsers();
  document.getElementById("grant-search").addEventListener("input",renderUserOptions);
  document.getElementById("grant-email").addEventListener("change",function(){
    selectedGrantEmail=this.value||"";
  });
  document.getElementById("grant-form").addEventListener("submit",function(e){
    e.preventDefault();
    var email=val("grant-email"), msg=document.getElementById("adm-msg"),
        btn=document.getElementById("grant-btn");
    if(!email){msg.innerHTML='<div class="msg err">Select a user email first.</div>';return;}
    btn.disabled=true;
    sb.rpc("make_admin_by_email",{p_email:email}).then(function(r){
      btn.disabled=false;
      if(r.error){msg.innerHTML='<div class="msg err">'+esc(r.error.message||"Could not make admin.")+"</div>";return;}
      msg.innerHTML='<div class="msg ok">'+esc(email)+" is now an Admin.</div>";
      refresh(); loadUsers();
    });
  });
  document.getElementById("create-gen").addEventListener("click",function(){
    var chars="ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789",
        bytes=new Uint8Array(12), out="";
    (window.crypto||{}).getRandomValues?crypto.getRandomValues(bytes):
      bytes.forEach(function(_,i){bytes[i]=Math.floor(Math.random()*256);});
    bytes.forEach(function(b){out+=chars[b%chars.length];});
    document.getElementById("create-pass").value="Qrc-"+out;
  });
  document.getElementById("create-form").addEventListener("submit",function(e){
    e.preventDefault();
    var name=val("create-name"), email=val("create-email").toLowerCase(),
        pass=document.getElementById("create-pass").value,
        msg=document.getElementById("create-msg"),
        out=document.getElementById("create-out"),
        btn=document.getElementById("create-btn");
    if(pass.length<8){msg.innerHTML='<div class="msg err">Temporary password must be at least 8 characters.</div>';return;}
    btn.disabled=true; out.innerHTML="";
    msg.innerHTML='<div class="msg info">Creating admin account for '+esc(email)+"...</div>";
    /* Secondary client: own storage key, no persisted session, so the
       Super Admin session on the main client is untouched. */
    var anon=window.supabase.createClient(CFG.SUPABASE_URL,CFG.SUPABASE_ANON_KEY,
      {auth:{persistSession:false,autoRefreshToken:false,storageKey:"qrc-admin-create"}});
    function finish(existing,needsConfirm){
      sb.rpc("make_admin_by_email",{p_email:email}).then(function(r){
        btn.disabled=false;
        if(anon.auth.signOut) anon.auth.signOut();
        if(r.error){
          msg.innerHTML='<div class="msg err">'+esc(r.error.message||"Account created but admin role could not be granted.")+"</div>";
          return;
        }
        msg.innerHTML="";
        var loginText="QRC Eziowelle Admin Login\nWebsite: "+location.origin+location.pathname+
          "\nEmail: "+email+(existing?"":"\nTemporary password: "+pass);
        out.innerHTML='<div class="msg ok"><strong>Admin account ready.</strong> Send these login details to '+esc(name||email)+".</div>"+
          '<div class="card"><p><strong>Email:</strong> '+esc(email)+"</p>"+
          (existing
            ? '<p>This email already had an account, so it was made Admin. Their existing password was not changed; the temporary password above was not set.</p>'
            : '<p><strong>Temporary password:</strong> '+esc(pass)+"</p>"+
              (needsConfirm?'<p>A confirmation email was sent. They must confirm the account first, then sign in.</p>':"")+
              '<p>Ask them to change this password after their first sign in.</p>')+
          '<p><button class="btn" type="button" id="create-copy">Copy Login Details</button></p></div>';
        document.getElementById("create-copy").addEventListener("click",function(){
          var b=this;
          function done(ok){b.textContent=ok?"Copied":"Copy failed";}
          if(navigator.clipboard&&navigator.clipboard.writeText)
            navigator.clipboard.writeText(loginText).then(function(){done(true);},function(){done(false);});
          else done(false);
        });
        e.target.reset(); refresh(); loadUsers();
      });
    }
    anon.auth.signUp({email:email,password:pass,
      options:{data:{full_name:name,requested_role:"admin"}}}).then(function(r){
      if(r.error){
        if(/already|exists|registered/i.test(r.error.message||"")){finish(true,false);return;}
        btn.disabled=false;
        msg.innerHTML='<div class="msg err">'+esc(r.error.message||"Could not create account.")+"</div>";
        return;
      }
      /* Supabase hides existing-email signups: user returned with no
         identities means the account already existed. */
      var u=r.data&&r.data.user;
      var existing=!!(u&&u.identities&&u.identities.length===0);
      finish(existing,!existing&&!(r.data&&r.data.session));
    });
  });
}

/* Super Admin only: bulk result codes. Generation, batch listing and
   revocation run in SQL RPCs (migration 009) that re-check the
   super_admin role server-side; a normal admin calling them directly
   is rejected by the database. Codes are not tied to any admission
   number: generate e.g. 500 for a session/term, download the TXT,
   give one code to each student. Each code works once only. */
function resultCodeSessions(){
  var out=[];
  for(var y=2024;y<=2030;y++) out.push(y+"/"+(y+1));
  return out;
}
function resultCodeSessionOptions(sel){
  var sessions=resultCodeSessions();
  if(sel&&sessions.indexOf(sel)<0) sessions.push(sel);
  return sessions.map(function(s){
    return '<option'+(s===sel?" selected":"")+'>'+esc(s)+"</option>";}).join("");
}
function pageCodes(){
  var lastBatch=null, batchRows=[], codeRows=[];
  pagerReset("code-batches"); pagerReset("code-list");
  /* plain codes live in memory only, never stored */
  portalChrome("codes",'<h2 class="sans">Result-Checking Codes</h2>'+
  '<div class="card"><h3>Generate Codes</h3><div id="code-msg"></div><form id="code-form">'+
  '<div class="dash-filters">'+
  '<label>Session<select id="c-session">'+resultCodeSessionOptions("2026/2027")+'</select></label>'+
  '<label>Term<select id="c-term">'+termOptions("First Term")+'</select></label>'+
  '</div>'+
  '<label>Number of codes</label><input id="c-count" type="number" min="1" max="2000" step="1" value="100" required>'+
  '<div class="code-quick"><span>Quick select:</span>'+
  [100,200,500,1000].map(function(n){
    return '<button type="button" class="btn small alt" data-code-count="'+n+'">'+n+'</button>';}).join("")+
  '</div>'+
  '<p><button class="btn" type="submit" id="c-btn">Generate Codes</button></p></form><div id="code-out"></div></div>'+
  '<label for="code-search">Search codes</label>'+
  '<input id="code-search" type="search" placeholder="Session, term, status or admission number" autocomplete="off">'+
  '<h3 class="sans">Generated Batches</h3><div id="code-batches">'+emptyBox("Loading...")+"</div>"+
  '<h3 class="sans">Recent Codes (metadata only)</h3><div id="code-list">'+emptyBox("Loading...")+"</div>");
  /* Default session/term from School Settings when available. */
  dashSettings().then(function(s){
    var sess=document.getElementById("c-session"), term=document.getElementById("c-term");
    if(sess&&s.current_session){
      if(!Array.prototype.some.call(sess.options,function(o){return o.value===s.current_session;})){
        var opt=document.createElement("option"); opt.textContent=s.current_session; sess.appendChild(opt);
      }
      sess.value=s.current_session;
    }
    if(term&&s.current_term) term.value=s.current_term;
  });
  Array.prototype.forEach.call(document.querySelectorAll("[data-code-count]"),function(b){
    b.addEventListener("click",function(){
      document.getElementById("c-count").value=b.getAttribute("data-code-count");
    });
  });
  function batchText(){
    if(!lastBatch) return "";
    return "Queen of the Rosary Comprehensive Secondary School, Eziowelle\n"+
      "Result-Checking Codes\n"+
      "Session: "+lastBatch.session_name+"\n"+
      "Term: "+lastBatch.term_name+"\n"+
      "Number of codes: "+lastBatch.codes.length+"\n"+
      "Generated: "+new Date().toLocaleString("en-NG")+"\n"+
      "Each code works once only. Give one code to each student.\n\n"+
      lastBatch.codes.join("\n")+"\n";
  }
  function showBatch(){
    var out=document.getElementById("code-out");
    if(!out||!lastBatch) return;
    out.innerHTML='<div class="msg ok"><b>'+lastBatch.codes.length+' codes generated</b> for '+
      esc(lastBatch.session_name)+' '+esc(lastBatch.term_name)+
      '.<br><b>Download them now.</b> For security the plain codes cannot be shown again after you leave this page.</div>'+
      '<p class="code-actions"><button type="button" class="btn" id="c-download">Download TXT</button> '+
      '<button type="button" class="btn alt" id="c-copy">Copy All Codes</button></p>'+
      '<div id="c-copy-msg"></div>'+
      '<details><summary class="sans">Preview codes</summary>'+
      '<textarea class="code-preview" readonly rows="10">'+esc(lastBatch.codes.join("\n"))+'</textarea></details>';
    document.getElementById("c-download").addEventListener("click",function(){
      var name="qrc-result-codes-"+lastBatch.session_name.replace("/","-")+"-"+
        lastBatch.term_name.toLowerCase().replace(/\s+/g,"-")+"-"+lastBatch.codes.length+".txt";
      var url=URL.createObjectURL(new Blob([batchText()],{type:"text/plain;charset=utf-8"}));
      var a=document.createElement("a");
      a.href=url; a.download=name; document.body.appendChild(a); a.click();
      a.remove(); setTimeout(function(){URL.revokeObjectURL(url);},1000);
    });
    document.getElementById("c-copy").addEventListener("click",function(){
      var done=function(ok){
        document.getElementById("c-copy-msg").innerHTML=ok
          ?'<div class="msg ok">All '+lastBatch.codes.length+' codes copied.</div>'
          :'<div class="msg err">Copy failed. Use Download TXT instead.</div>';
      };
      if(navigator.clipboard&&navigator.clipboard.writeText){
        navigator.clipboard.writeText(lastBatch.codes.join("\n")).then(function(){done(true);},function(){done(false);});
      }else{
        var ta=document.querySelector(".code-preview");
        if(ta){ta.focus();ta.select();done(document.execCommand&&document.execCommand("copy"));}
        else done(false);
      }
    });
  }
  function renderBatches(){
      var el=document.getElementById("code-batches"); if(!el) return;
      if(!batchRows.length){el.innerHTML=emptyBox("No code batches generated yet.");return;}
      var shown=batchRows.filter(function(b){
        return searchMatch(val("code-search"),[b.session_name,b.term_name,
          (b.created_at||"").slice(0,10),b.total,b.unused,b.redeemed,b.revoked]);});
      if(!shown.length){el.innerHTML=emptyBox("No code batches match that search.");return;}
      el.innerHTML='<div class="tablewrap"><table><thead><tr><th>Generated</th><th>Session</th><th>Term</th><th>Total</th><th>Unused</th><th>Used</th><th>Revoked</th><th></th></tr></thead><tbody>'+
      pagerSlice("code-batches",shown).map(function(b){return "<tr><td>"+esc((b.created_at||"").slice(0,10))+"</td><td>"+esc(b.session_name)+"</td><td>"+esc(b.term_name)+"</td><td>"+b.total+"</td><td>"+b.unused+"</td><td>"+b.redeemed+"</td><td>"+b.revoked+"</td><td>"+
        (Number(b.unused)>0?'<button class="btn small alt" data-revoke-batch="'+esc(b.batch_id)+'">Revoke Unused</button>':"")+"</td></tr>";}).join("")+"</tbody></table></div>"+pagerHtml("code-batches",shown.length);
      pagerBind(el,"code-batches",renderBatches);
      Array.prototype.forEach.call(el.querySelectorAll("[data-revoke-batch]"),function(btn){
        btn.addEventListener("click",function(){
          if(!confirm("Revoke every unused code in this batch? They will stop working immediately."))return;
          sb.rpc("revoke_result_code_batch",{p_batch_id:btn.getAttribute("data-revoke-batch")}).then(function(rr){
            if(!rr.error) refresh();
          });
        });
      });
  }
  function refreshBatches(){
    sb.rpc("list_result_code_batches").then(function(r){
      var el=document.getElementById("code-batches"); if(!el) return;
      if(r.error){el.innerHTML=emptyBox("Batch summary will appear after the latest update (migration 009) is run.");return;}
      batchRows=r.data||[]; renderBatches();
    });
  }
  function renderList(rows){
    if(rows) codeRows=rows;
    rows=codeRows;
    var el=document.getElementById("code-list"); if(!el) return;
    if(!rows||!rows.length){el.innerHTML=emptyBox("No codes generated yet.");return;}
    var shown=rows.filter(function(c){
      return searchMatch(val("code-search"),[c.admission_number||"Any student",
        c.session_name,c.term_name,c.status,(c.created_at||"").slice(0,10)]);});
    if(!shown.length){el.innerHTML=emptyBox("No codes match that search.");return;}
    el.innerHTML='<div class="tablewrap"><table><thead><tr><th>Admission No</th><th>Session</th><th>Term</th><th>Uses</th><th>Status</th><th>Generated</th><th></th></tr></thead><tbody>'+
    pagerSlice("code-list",shown).map(function(c){return "<tr><td>"+esc(c.admission_number||"Any student")+"</td><td>"+esc(c.session_name)+"</td><td>"+esc(c.term_name)+"</td><td>"+c.used_count+"/"+c.max_uses+"</td><td>"+esc(c.status)+"</td><td>"+esc((c.created_at||"").slice(0,10))+"</td><td>"+
      (c.status==="unused"?'<button class="btn small alt" data-revoke-code="'+c.id+'">Revoke</button>':"")+"</td></tr>";}).join("")+"</tbody></table></div>"+pagerHtml("code-list",shown.length);
    pagerBind(el,"code-list",function(){renderList();});
    Array.prototype.forEach.call(el.querySelectorAll("[data-revoke-code]"),function(b){
      b.addEventListener("click",function(){
        if(!confirm("Revoke this code? It will stop working immediately."))return;
        sb.rpc("revoke_result_code",{p_code_id:b.getAttribute("data-revoke-code")}).then(refresh);
      });
    });
  }
  function refreshList(){
    sb.from("result_access_codes")
    .select("id,admission_number,session_name,term_name,max_uses,used_count,status,batch_id,created_at")
    .order("created_at",{ascending:false}).limit(1000).then(function(r){
      if(r.error){
        /* Migration 009 not run yet: fall back to the old columns. */
        sb.from("result_access_codes")
        .select("id,admission_number,session_name,term_name,max_uses,used_count,status,created_at")
        .order("created_at",{ascending:false}).limit(1000).then(function(r2){renderList(r2.data);});
        return;
      }
      renderList(r.data);
    });
  }
  function refresh(){refreshBatches();refreshList();}
  document.getElementById("code-search").addEventListener("input",function(){
    pagerReset("code-batches"); pagerReset("code-list");
    renderBatches(); renderList();
  });
  refresh();
  document.getElementById("code-form").addEventListener("submit",function(e){
    e.preventDefault();
    var btn=document.getElementById("c-btn"),msg=document.getElementById("code-msg");
    var session=val("c-session"),term=val("c-term"),count=parseInt(val("c-count"),10);
    if(!count||count<1||count>2000){
      msg.innerHTML='<div class="msg err">Enter a number of codes between 1 and 2000.</div>';return;
    }
    if(!confirm("Generate "+count+" result codes for "+session+" "+term+"? Each code works once only."))return;
    btn.disabled=true;msg.innerHTML='<div class="msg info">Generating '+count+' codes, please wait...</div>';
    sb.rpc("generate_result_codes",{p_session:session,p_term:term,p_count:count}).then(function(r){
      btn.disabled=false;
      if(r.error||!r.data||!r.data.codes){
        /* Show the real database error instead of guessing: the old
           generic message hid the actual cause (migration 010). */
        var why=(r.error&&r.error.message)?r.error.message:"no codes were returned";
        msg.innerHTML='<div class="msg err">Code generation failed: '+esc(why)+'</div>';return;
      }
      msg.innerHTML="";
      lastBatch={batch_id:r.data.batch_id,session_name:r.data.session_name||session,
        term_name:r.data.term_name||term,codes:r.data.codes};
      showBatch();
      refresh();
    });
  });
}

/* ---------- router ---------- */
function render(){
  var r=route();
  if(r[0]==="portal") return portalPage(r[1]);
  switch(r[0]){
    case undefined: case "": return pageHome();
    case "about": return pageAbout();
    case "academics": return pageAcademics();
    case "admissions": return pageAdmissions();
    case "news": return pageNews();
    case "events": return pageEvents();
    case "gallery": return pageGallery();
    case "contact": return pageContact();
    case "results": return pageResults();
    case "result-sheet": return pageResultSheet();
    case "portal-gateway": return pagePortalGateway();
    case "login": return pageLogin(r[1]);
    case "register": return pageRegister(r[1]);
    default: return pageHome();
  }
}
window.addEventListener("hashchange",render);
loadSession().then(render);
})();
