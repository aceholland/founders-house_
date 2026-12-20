import { Button, Card, Note, Screen } from '../../ui/kit';
import { navigate } from '../../core/nav';
import { requestCamera } from '../../core/cameraRequest';
import { feedback, Priority } from '../../core/feedback';
import { useProfile } from '../../core/profile';
import { useVoiceActions } from '../../core/voice';
import { canUseBank } from '../see/CheckoutReview';

export default function CheckoutHub() {
  const hindi=useProfile().language.startsWith('hi');
  const t=(en:string,hi:string)=>hindi?hi:en;
  const enabled=canUseBank();
  const ready=()=>!document.hidden && feedback.current?.priority!==Priority.DANGER;
  function scan(){ if(enabled && ready())requestCamera('/see','scan'); }
  function practice(){ if(ready())navigate('/pay'); }
  useVoiceActions(t('Scan and pay','स्कैन और भुगतान'),[
    {say:['practice checkout','practice payment','start practice','अभ्यास करें'],run:practice},
    ...(enabled?[{say:['scan upi qr','scan upi','upi payment','real payment','यूपीआई स्कैन करें'],run:scan}]:[])
  ]);
  return <Screen title={t('Scan & pay','स्कैन और भुगतान')} icon="qr" tone="visual"
      subtitle={t('Choose a real QR review or a practice payment.','असली क्यूआर की जाँच या भुगतान का अभ्यास चुनें।')}>
    <Card tone="visual">
      <h2>{t('Pay with a UPI app','यूपीआई ऐप से भुगतान')}</h2>
      <Note kind="warn">{t('Stop walking before scanning. QR only, no walking alerts.','रुककर स्कैन करें। यहाँ केवल क्यूआर स्कैन होगा, रास्ते की चेतावनियाँ नहीं मिलेंगी।')}</Note>
      <p>{t('Scan a plain UPI address QR. Check the recipient and amount, then choose a trusted UPI app for final approval.','यूपीआई पता वाला क्यूआर स्कैन करें। नाम, पता और राशि जाँचें। अंतिम मंज़ूरी अपने यूपीआई ऐप में दें।')}</p>
      <Button icon="camera" big kind="primary" disabled={!enabled} onClick={scan}>{t('Scan UPI QR','यूपीआई स्कैन करें')}</Button>
      {!enabled&&<Note>{t('UPI review needs the Android app. You can practice here.','यूपीआई के लिए एंड्रॉयड ऐप चाहिए। यहाँ अभ्यास कर सकते हैं।')}</Note>}
    </Card>
    <Card tone="touch">
      <h2>{t('Practice only','केवल अभ्यास')}</h2>
      <p>{t('Try ₹200 at a fictional shop. No bank app opens and no money moves.','काल्पनिक दुकान में ₹200 का अभ्यास करें। कोई पैसा नहीं जाएगा।')}</p>
      <Button icon="qr" big onClick={practice}>{t('Practice checkout','अभ्यास करें')}</Button>
      <Button icon="card" onClick={()=>navigate('/sample-review')}>{t('Try a sample QR review','क्यूआर की जाँच का अभ्यास')}</Button>
    </Card>
    <Note kind="warn">{t('Never say or type your PIN in Riri. For signed or order-specific codes, scan directly in your UPI app.','रिरी में पिन कभी न बोलें या लिखें। ऑर्डर वाले क्यूआर अपने यूपीआई ऐप में स्कैन करें।')}</Note>
  </Screen>;
}
