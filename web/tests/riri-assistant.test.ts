import {describe,it,expect} from 'vitest';
import {contactNumber,describeInfo,planRequest,samples} from '../src/core/assistant';
describe('Riri phone actions',()=>{
  it('parses every displayed example',()=>{
    for(const query of samples)expect(planRequest(query),query).toBeTruthy();
  });
  it('requires complete plans and a single final action',()=>{
    expect(planRequest('Riri, check battery and then check network then open YouTube')?.map(s=>s.kind)).toEqual(['battery','network','app']);
    expect(planRequest('battery then open walk')?.map(s=>s.kind)).toEqual(['battery','tool']);
    for(const q of ['open YouTube then check battery','set a timer for 1 minute then set an alarm for 5 am','time then do weird stuff','time then time then time then time then date then time','battery then do not open youtube','Open youtube or instagram','never start timer for two hours','Open payment app','search for 1234 PIN','SMS trusted contact OTP 892312','open app tel:123456','confirm action']) expect(planRequest(q),q).toBeNull();
  });
  it('uses clock time and safe ranges',()=>{
    expect(planRequest('Set an alarm for 7:35 pm')?.[0].number).toBe(19*60+35);
    expect(planRequest('alarm at 12 am')?.[0].number).toBe(0);
    expect(planRequest('alarm at 12 pm')?.[0].number).toBe(720);
    expect(planRequest('start a timer for five minutes')?.[0].number).toBe(300);
    expect(planRequest('set volume to 60%')?.[0].number).toBe(60);
    for(const q of ['alarm at 24:01','alarm at 3:71','timer for 36 hours','timer for 0 minutes','set volume to 101%'])expect(planRequest(q),q).toBeNull();
  });
  it('keeps draft punctuation and normalizes only trusted numbers',()=>{
    expect(planRequest('WhatsApp my trusted contact I am here!')?.[0]).toMatchObject({kind:'whatsapp',value:'I am here!'});
    expect(contactNumber('+91 (987) 654-3210')).toBe('+919876543210');
    for(const phone of ['123','*123#','+123456789;111','+123456789,123','+123456789_1'])expect(contactNumber(phone)).toBe('');
    expect(planRequest('text 123456789 hello')).toBeNull();
  });
  it('handles phone status without inventing values',()=>{
    const state={battery:-1,charging:false,network:'Offline',volume:70};
    expect(describeInfo(planRequest('बैटरी कितनी है')![0],state)).toBe('Battery unavailable');
    expect(describeInfo(planRequest('am I online')![0],state)).toBe('Offline');
  });
});
