import {walletPose, type Example} from '../../core/rehearsal';
import type {ResourceOwner} from '../../core/resources';

// Redraw the visual sources used for the walkthrough at their original
// resolution. No labels, answers or detector outputs are injected.
export function openExample(owner:ResourceOwner,mode:Example){
  const board=document.createElement('canvas');
  board.width=mode==='ink'?492:960;
  board.height=mode==='ink'?125:720;
  const c=board.getContext('2d')!;
  const started=performance.now();
  const rect=(x:number,y:number,w:number,h:number,color:string|CanvasGradient,r=0)=>{c.beginPath();c.roundRect(x,y,w,h,r);c.fillStyle=color;c.fill()};
  const poly=(color:string,...p:[number,number][])=>{c.beginPath();c.moveTo(...p[0]);for(let point of p.slice(1))c.lineTo(...point);c.closePath();c.fillStyle=color;c.fill()};
  function grad(x:number,y:number,a:number,b:number,colors:string[]){let g=c.createLinearGradient(x,y,a,b);colors.forEach((k,i)=>g.addColorStop(i/(colors.length-1),k));return g}
  function room(chairX:number,chairScale:number){
    rect(0,0,960,720,grad(0,0,800,550,['#efe9d9','#cfb79d']));
    rect(0,470,960,250,grad(0,470,0,720,['#ac8361','#deaf7d']));
    rect(0,443,960,28,'#fff0d6');
    for(let i=0;i<5;i++)rect(0,491+48*i,960,2,'#57371b40');
    c.save();c.translate(chairX,380);c.scale(chairScale,chairScale);
    c.save();c.filter='blur(17px)';c.fillStyle='#271c1359';c.beginPath();c.ellipse(11,237,207,43,.02,0,Math.PI*2);c.fill();c.restore();
    const wood=(x:number,y:number,w:number,h:number)=>rect(x,y,w,h,grad(x,y,x+w,y,['#634125','#b78b51','#825332','#55331b']),5);
    wood(-128,-279,24,455);wood(79,-263,24,460);
    for(let x=-84;x<71;x+=33) wood(x,-221,14,211);
    poly('#593113',[-128,-281],[86,-266],[87,-217],[-128,-231]);
    poly('#945d32',[-113,-278],[99,-264],[100,-216],[-113,-229]);
    wood(-53,30,25,222);wood(165,32,27,238);
    poly('#724425',[-131,-29],[-57,48],[-57,83],[-131,0]);
    poly('#583419',[-57,48],[195,62],[195,94],[-57,83]);
    poly('#b58a5d',[-131,-29],[100,-15],[195,62],[-57,48]);
    poly('#35616a',[-133,-49],[101,-37],[198,42],[198,62],[-59,49],[-133,-30]);
    poly('#74a3ad',[-133,-49],[101,-37],[198,42],[-59,29]);
    c.restore();
  }
  function paint(){
    if(mode==='moving'){
      const phase=(performance.now()-started)%6800;
      const distance=Math.max(2.23,6.25-Math.max(0,phase-1400)*.00196);
      room(169,1.25/distance);
    }else if(mode==='room')room(440,.8);
    else if(mode==='wallet'){
      const shift=walletPose();
      rect(0,0,960,720,shift>0?'#efdcbd':shift<0?'#d5d5a3':'#ead2a4');
      c.save();c.translate(480+18*shift,360+14*shift);c.rotate(shift*.31);c.scale(1.6,1.6);
      c.shadowColor='#5b351e66';c.shadowBlur=12;c.shadowOffsetY=6;
      rect(-108,-65,216,130,'#253678',12);c.shadowColor='transparent';
      rect(-108,-69,216,130,'#4159ca',12);
      c.strokeStyle='#849bfa';c.setLineDash([4,3]);c.lineWidth=1.4;c.beginPath();c.roundRect(-101,-62,202,116,7);c.stroke();
      rect(31,-21,81,42,'#171629',12);
      c.fillStyle='#efca63';c.beginPath();c.arc(54,0,10,0,Math.PI*2);c.fill();c.restore();
    }else if(mode==='ink'){
      rect(0,0,492,125,'#fff');
      c.strokeStyle = '#1e2b6c'; c.lineCap = 'round'; c.lineJoin = 'round'; c.lineWidth = 6.2;
      c.stroke(new Path2D(
        'M20 25 Q18 66 20 93 M64 19 Q63 51 61 94 M21 57 L62 54 ' +
        'M92 27 L87 92 L127 90 M87 61 L119 59 M89 27 L125 25 M147 26 Q145 60 144 92 L179 90 ' +
        'M198 20 L196 90 L234 91 M266 23 C241 18 234 82 257 92 C296 99 302 15 266 23 ' +
        'M344 96 L347 22 C387 10 403 51 349 57 L391 91 M406 36 L404 94 M404 20 L406 18 ' +
        'M429 93 L431 42 Q432 71 448 46 Q455 38 457 42 M474 43 L471 91 M473 23 L474 20'));
    }else{
      rect(0,0,960,720,'#fff');
      c.font='bold 72px Arial';c.fillStyle='#133e41';
      c.fillText('LOTUS CLINIC',118,202);
      c.fillStyle='#161615';c.font='bold 65px Arial';c.fillText('Room 204',118,335);
      c.fillText(mode==='hospital'?'Registration':'Reception',118,463);
    }
  }
  paint();
  const stream=board.captureStream(12);
  const timer=window.setInterval(paint,90);
  owner.cleanup(()=>{
    window.clearInterval(timer);
    stream.getTracks().forEach(track=>track.stop());
    board.width=0;board.height=0;
  });
  return stream;
}
