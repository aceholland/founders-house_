// Only sample INPUTS. The same OCR, object and document readers process
// the examples as the user's files. No camera or storage access here.
export const weatherText='Rain falls from clouds. Sunlight warms water. Water evaporates and forms clouds again.';
export const storyExample='Hello, Mina. Mina loves rainbows.';

export function practiceCard(type:'school'|'class'|'library') {
  const c=document.createElement('canvas');
  const library=type==='library';
  c.width=library?1024:1250;
  c.height=library?700:660;
  const ctx=c.getContext('2d');
  if(!ctx)throw Error('Image preview unavailable.');
  ctx.fillStyle=library?'#fffaf2':'#fff';
  ctx.fillRect(0,0,c.width,c.height);
  ctx.fillStyle='#212124';ctx.textAlign='center';
  if(library){
    ctx.font='bold 85px Arial';ctx.fillText('City Library',512,215);
    ctx.font='58px Arial';ctx.fillText('Reading Room',512,345);ctx.fillText('Second Floor',512,465);
    ctx.fillRect(210,536,604,5);
  }else{
    ctx.font='bold 78px Arial';
    ctx.fillText(type==='class'?'Rain falls from clouds.':'RAMP CLOSED',625,357);
  }
  return c;
}

export function practiceFile(type:'school'|'library') {
  return new Promise<File>((resolve,reject)=>{
    const card=practiceCard(type);
    card.toBlob(blob=>{
      card.width=card.height=0;
      if(blob)resolve(new File([blob],type==='school'?'Sample entrance.png':'Sample library.png',{type:'image/png'}));
      else reject(Error('Cannot open this example.'));
    },'image/png');
  });
}
