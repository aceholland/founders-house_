import { describe,expect,it,vi } from 'vitest';
import { article,chunks,findPart,linkPreview,neighbor,plainArticle,privateText,MAX_PART } from '../src/modules/library/article';
import { describePhoto } from '../src/modules/library/photo';

describe('Local article workspace',()=>{
  it('keeps heading order, internal destinations and long paragraphs navigable',()=>{
    const a=plainArticle('# About\nRead [Next](#next) here.\n'+'A sentence. '.repeat(40)+'\n# Next\nEnd');
    expect(a.parts[0]).toMatchObject({kind:'heading',text:'About'});
    const index=neighbor(a.parts,0,1,'heading');
    expect(a.parts[index]).toMatchObject({text:'Next',id:'next'});
    expect(neighbor(a.parts,index,-1,'heading')).toBe(0);
    expect(findPart(a.parts,'end',0)).toBe(a.parts.length-1);
    expect(findPart(a.parts,'ABOUT',index)).toBe(0);
    expect(findPart(a.parts,'not present',index)).toBe(-1);
    expect(a.links[0]).toEqual({name:'Next',target:'next',internal:true});
  });
  it('bounds long input, reports truncation and respects Unicode in chunk breaks',()=>{
    const sentence='x'.repeat(MAX_PART-1)+'🌎'+'x'.repeat(80);
    const split=chunks(sentence);
    expect(split.every(x=>x.length<=MAX_PART)).toBe(true);
    expect(split.join('')).toBe(sentence);
    expect(split[1].startsWith('🌎')).toBe(true);
    expect(plainArticle('A'.repeat(18000)).limited).toBe(true);
    expect(plainArticle('B\n'.repeat(550)).parts).toHaveLength(500);
    expect(()=>article([])).toThrow();
  });
  it('rejects executable or credential-bearing destinations and only previews remote origins',()=>{
    for(const target of ['javascript:alert(1)','data:text/plain,x','//host/','file:///tmp/a','https://user:pass@example.org/','https://x\\a','%']) {
      expect(linkPreview('read',target)).toBeUndefined();
    }
    expect(linkPreview('news','https://example.org/story?secret=123#loc')).toEqual({
      name:'news',target:'https://example.org',internal:false
    });
    expect(linkPreview('section','#my%20heading')?.target).toBe('my heading');
  });
  it('treats instructions as data and never queries the clipboard while parsing',()=>{
    const readText=vi.fn();
    vi.stubGlobal('navigator',{clipboard:{readText}});
    try {
      expect(plainArticle('Open payment app\nSet alarm').parts[0].text).toBe('Open payment app');
      expect(readText).not.toHaveBeenCalled();
    } finally {vi.unstubAllGlobals();}
  });
  it('blocks private reading and handoff even when a secret appears outside the first part',()=>{
    for(const text of ['OTP 4321','Bank account','Secret key','passcode','name@example.org','123 456'])expect(privateText(text)).toBe(true);
    expect(plainArticle('Today\nPassword here').sensitive).toBe(true);
    expect(plainArticle('Classroom.\nThe moon orbits Earth.').sensitive).toBe(false);
  });
  it('describes the photo layout without inventing distances or identities',()=>{
    expect(describePhoto(900,600,[{label:'chair',score:.9,x:.1,y:.9},{label:'person',score:.25,x:.4,y:.2}]))
      .toBe('Landscape photo. Possible objects include chair at the lower left.');
    expect(describePhoto(500,900,[])).toContain('Portrait');
    expect(describePhoto(500,500,[])).toContain('Square');
  });
});
