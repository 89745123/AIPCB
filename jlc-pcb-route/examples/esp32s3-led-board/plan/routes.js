// Explicit (AI-authored, hand-planned) PCB routing for the ESP32-S3 WS2812B board.
// Units: design uses mil. Waypoints are written in mm and converted; pad endpoints
// are taken from the actual built pad geometry (plan/pads.json) so they land exactly.
const fs=require('fs');
const design=JSON.parse(fs.readFileSync('design.json','utf8'));
const padData=JSON.parse(fs.readFileSync('plan/pads.json','utf8'));
const byKey=new Map(padData.pads.map(p=>[p.ref+'.'+p.num,p]));
function P(ref,num){ const p=byKey.get(ref+'.'+num); if(!p) throw new Error('no pad '+ref+'.'+num); if(p.net==='') throw new Error('pad '+ref+'.'+num+' has no net'); return [p.x,p.y]; }
const K=39.3701;
const M=(x,y)=>[+(x*K).toFixed(2), +(y*K).toFixed(2)];
const T=[]; const V=[];
const add=(net,layer,width,pts)=>{ if(net==='GND'&&false) return; T.push({net,layer,width,points:pts}); };
const via=(net,x,y)=>{ V.push({net,at:[+x.toFixed(2),+y.toFixed(2)],diameter:24,drill:12}); };
const W5=40, W5B=32, W5N=22, W3=24, WU=12, WS=10, WG=12;
// ---------- GND stitching vias + antenna-adjacent stubs
for(const [x,y] of [[13.5,33.0],[22.5,33.0],[13.5,42.5],[22.5,42.5],[38.0,3.5],[46.0,3.5],[54.0,3.5],[62.0,3.5],[70.0,3.5],[78.0,3.5],[86.0,3.5],[2.5,26.5],[26.4,17.5],[14.5,10.6],[46.5,34.0],[30.0,49.5],[47.5,50.2],[47.5,44.0]]){ const [mx,my]=M(x,y); via('GND',mx,my); }
add('GND',1,WG,[P('U1','1'),M(7.9,46.885)]);
add('GND',1,WG,[P('U1','40'),M(28.6,46.885)]);
// GND stubs for pads outside the main pour inset (J1 shell 2/3, SW2.1, U2.1, C4.1, C5.1)
add('GND',1,WG,[P('J1','2'),P('J1','1')]);
add('GND',1,WG,[P('J1','3'),P('J1','4')]);
add('GND',1,WG,[P('SW2','1'),M(0.9,44.5),M(4.0,44.5)]);
via('GND',...M(38.0,42.0));
add('GND',1,WG,[P('U2','1'),M(38.0,43.7),M(38.0,42.0)]);
via('GND',...M(46.5,42.0));
add('GND',1,WG,[P('C4','1'),M(46.5,43.8),M(46.5,42.0)]);
add('GND',1,WG,[P('C5','1'),M(41.7,46.5),M(41.7,43.0)]);
// ---------- USB-C VBUS -> C1/C3 -> trunk
// 5V VBUS: vias at J1, bottom to via under C1, top to C1/C3 (keeps the USB pair free)
add('5V',1,W5N,[P('J1','A4B9'),M(8.9,22.4),M(8.9,23.4)]);
via('5V',...M(8.9,23.4));
add('5V',2,W5N,[M(8.9,23.4),M(13.8,23.4),M(13.8,20.2),M(16.2,20.2)]);
via('5V',...M(16.2,20.2));
add('5V',1,W5N,[M(16.2,20.2),P('C1','2')]);
add('5V',1,W5B,[P('C1','2'),M(16.2,22.6),M(18.7,22.6),P('C3','2')]);
add('5V',1,W5N,[P('J1','B4A9'),M(6.8,17.6)]);
via('5V',...M(6.8,17.6));
add('5V',2,W5N,[M(6.8,17.6),M(13.8,17.6),M(13.8,20.2)]);
add('5V',1,W5B,[P('C3','2'),M(25.2,21.5)]);
// 5V trunk down x=25.2 to LED rail y=0.85
add('5V',1,W5,[M(25.2,21.5),M(25.2,0.85)]);
add('5V',1,W5,[M(25.2,0.85),M(92.45,0.85)]);
// C9 5V branch
add('5V',1,W5B,[M(25.2,11.5),P('C9','2')]);
// U3 VCC + C18 5V branch
add('5V',1,W5B,[M(25.2,15.6),M(31.7,15.6),P('C18','2')]);
add('5V',1,W5B,[M(26.55,15.6),P('U3','5')]);
// LED VDD + decoupling cap branches
for(let n=1;n<=8;n++){ const x=34+8*(n-1); const xp=+(x+0.5).toFixed(2); const xc=+(x+1.2).toFixed(2); const xv=+(x+2.45).toFixed(2); add('5V',1,W5B,[M(xc,0.85),P('C'+(9+n),'2')]); add('5V',1,W5B,[M(xv,0.85),P('D'+n,'1')]); }
// U2 5V branch (lane x=32.0, y=52.0) + C2 + U2.3
add('5V',1,W5B,[M(25.2,21.5),M(25.2,26.6),M(32.0,26.6),M(32.0,52.0),M(41.2,52.0),P('C2','2')]);
add('5V',1,W5B,[P('C2','2'),P('U2','3')]);
// U4 VBUS pin: via between the USB pair, bottom to the C1 5V via
add('5V',1,W3,[P('U4','5'),M(11.5,19.3)]);
via('5V',...M(11.5,19.3));
add('5V',2,W5N,[M(11.5,19.3),M(11.5,20.2),M(13.8,20.2)]);
// ---------- 3V3
add('3V3',1,W3,[P('U1','2'),M(7.2,45.615)]);
via('3V3',...M(7.2,45.615));
add('3V3',1,W3,[M(7.2,45.615),P('C7','2')]);
add('3V3',1,W3,[P('C7','2'),P('C6','2')]);
{ const yC=P('C7','2')[1]; add('3V3',1,W3,[[+(6.0*K).toFixed(2),yC],P('R1','1')]); }
// 3V3 bottom: A -> R2 via -> C4/C5/U2 via chain
add('3V3',2,W3,[M(7.2,45.615),M(10.0,45.615),M(10.0,36.0),M(33.25,36.0),M(33.25,33.2)]);
via('3V3',...M(33.25,33.2));
add('3V3',1,W3,[M(33.25,33.2),P('R2','1')]);
via('3V3',...M(34.03,43.8));
add('3V3',2,W3,[M(33.25,33.2),M(34.03,33.2),M(34.03,43.8)]);
add('3V3',1,W3,[P('U2','4'),M(34.03,43.8)]);
via('3V3',...M(44.6,46.5));
add('3V3',2,W3,[M(34.03,43.8),M(34.03,40.0),M(44.6,40.0),M(44.6,46.5)]);
add('3V3',1,W3,[M(44.6,46.5),M(44.6,45.2),P('C4','2')]);
add('3V3',1,W3,[M(44.6,46.5),M(44.6,47.9),P('C5','2')]);
add('3V3',1,W3,[P('U2','2'),P('U2','4')]);
// ---------- USB-C DP/DN merge, ESD, series R, MCU
// DP: A6/B6 merge on top at x=9.7; U4.6 -> U4.1 tie
add('USB_DP',1,WU,[P('J1','A6'),M(9.7,20.25)]);
add('USB_DP',1,WU,[P('J1','B6'),M(9.7,19.25)]);
add('USB_DP',1,WU,[P('U4','6'),M(9.7,18.15)]);
add('USB_DP',1,WU,[M(9.7,18.15),M(9.7,25.5),M(6.25,25.5),P('R3','1')]);
add('USB_DP',1,WU,[P('U4','1'),P('U4','6')]);
// DN: A7/B7 merge on bottom; B7->U4.4 via bottom
via('USB_DN',...M(6.4,19.75));
via('USB_DN',...M(8.9,21.1));
via('USB_DN',...M(12.45,22.6));
add('USB_DN',1,WU,[P('J1','A7'),M(6.4,19.75)]);
add('USB_DN',1,WU,[P('J1','B7'),M(8.7,20.75),M(8.7,21.1),M(8.9,21.1)]);
add('USB_DN',1,WU,[P('U4','3'),P('U4','4')]);
add('USB_DN',2,WU,[M(6.4,19.75),M(4.9,19.75),M(4.9,22.6),M(12.45,22.6)]);
add('USB_DN',2,WU,[M(8.9,21.1),M(8.9,22.6)]);
// DN top from U4.4 to R4.1 (parallel to DP, same top layer)
add('USB_DN',1,WU,[P('U4','4'),M(12.45,26.1),M(7.0,26.1),M(7.0,31.65),P('R4','1')]);
// MCU_DP / MCU_DN: R3.2/R4.2 -> U1 pins 14/13
add('MCU_DP',1,WS,[P('R3','2'),P('U1','14')]);
add('MCU_DN',1,WS,[P('R4','2'),P('U1','13')]);
// ---------- CC1/CC2
via('CC1',...M(4.1,21.25));
via('CC1',...M(9.75,14.2));
add('CC1',1,WS,[P('J1','A5'),M(4.1,21.25)]);
add('CC1',2,WS,[M(4.1,21.25),M(4.1,14.2),M(9.75,14.2)]);
add('CC1',1,WS,[M(9.75,14.2),P('R5','1')]);
add('CC2',1,WS,[P('J1','B5'),M(9.0,18.25),M(9.0,11.4),P('R6','1')]);
// ---------- EN / BOOT
add('EN',1,WS,[P('U1','3'),M(7.2,44.345),M(7.2,43.75),P('R1','2')]);
add('EN',1,WS,[P('R1','2'),M(5.35,43.75),M(5.35,43.5),P('C8','2')]);
add('EN',1,WS,[P('R1','2'),M(6.0,37.625),P('SW2','4')]);
add('EN',1,WS,[M(6.0,37.625),P('SW2','3')]);
via('BOOT',...M(28.3,30.375));
via('BOOT',...M(35.5,31.5));
add('BOOT',1,WS,[P('U1','27'),M(28.3,30.375)]);
add('BOOT',2,WS,[M(28.3,30.375),M(28.3,29.0),M(35.5,29.0),M(35.5,31.5)]);
add('BOOT',1,WS,[P('R2','2'),M(35.5,31.5)]);
add('BOOT',1,WS,[P('R2','2'),M(35.5,31.5),M(35.5,25.125),P('SW1','3'),P('SW1','4')]);
// ---------- LED data
via('LED_DIN_3V3',...M(7.8,43.075));
via('LED_DIN_3V3',...M(27.5,9.6));
add('LED_DIN_3V3',1,WS,[P('U1','4'),M(7.8,43.075)]);
add('LED_DIN_3V3',2,WS,[M(7.8,43.075),M(1.5,43.075),M(1.5,12.0),M(27.0,12.0),M(27.0,9.6),M(27.5,9.6)]);
add('LED_DIN_3V3',1,WS,[M(27.5,9.6),P('U3','2')]);
add('LED_D5V',1,WS,[P('U3','4'),M(28.45,12.5),P('R7','1')]);
add('LED_SIG0',1,WS,[P('R7','2'),M(30.0,12.5),M(30.0,7.35),P('D1','4')]);
for(let n=1;n<=7;n++){ const x=34+8*(n-1); add('LED_SIG'+n,1,WS,[P('D'+n,'2'),M(x+4.0,10.65),M(x+4.0,7.35),P('D'+(n+1),'4')]); }
// ---------- write design
design.pcb={mode:'routed', place:design.pcb.place, rules:design.pcb.rules, tracks:T.map(t=>({net:t.net,layer:t.layer,width:t.width,points:t.points})), vias:V};
fs.writeFileSync('design.json', JSON.stringify(design,null,2));
console.log('tracks',T.length,'vias',V.length,'nets',new Set(T.map(t=>t.net)).size);
