import type { Need } from './profile';
import type { Tone } from '../ui/kit';

export interface Tool {
  id: string;
  title: string;
  blurb: string;
  icon: string;
  tone: Tone;
  group: 'See' | 'Hear' | 'Move' | 'Touch';
  for: Need[];
  keywords: string[];
}

export const TOOLS: Tool[] = [
  { id: 'guide', title: 'Walk', blurb: 'Obstacles, distance and an urgent STOP', icon: 'eye', tone: 'visual', group: 'See', for: ['vision'],
    keywords: ['guide', 'guide dog', 'obstacle', 'obstacles', 'walk', 'path', 'in front', 'ahead', 'start guide', 'गाइड', 'रास्ता', 'आगे', 'रुकावट'] },
  { id: 'scene', title: 'Describe', blurb: 'What is around me, with direction and distance', icon: 'camera', tone: 'visual', group: 'See', for: ['vision'],
    keywords: ['describe', 'around', 'scene', 'surroundings', 'what do you see', 'look', 'आसपास', 'बताओ', 'क्या है'] },
  { id: 'read', title: 'Read', blurb: 'Printed text and notes, read aloud', icon: 'book', tone: 'visual', group: 'See', for: ['vision'],
    keywords: ['read', 'text', 'document', 'letter', 'handwriting', 'notes', 'पढ़', 'पढ़ो', 'लिखा'] },
  { id: 'memory', title: 'Remember', blurb: 'Where did I leave my keys?', icon: 'memory', tone: 'visual', group: 'See', for: ['vision'],
    keywords: ['where did i', 'where are my', 'where is my', 'remember', 'memory', 'leave', 'left my', 'याद', 'कहाँ', 'रखा'] },
  { id: 'social', title: 'Faces', blurb: 'Expressions and people you know (opt-in)', icon: 'smile', tone: 'visual', group: 'See', for: ['vision'],
    keywords: ['face', 'faces', 'expression', 'smile', 'mood', 'emotion', 'who is this', 'who is that', 'who is in front', 'known people', 'चेहरा', 'मुस्कान', 'कौन है'] },
  { id: 'kiosk', title: 'Kiosk & pay', blurb: 'UPI review, practice and kiosk guidance', icon: 'card', tone: 'visual', group: 'See', for: ['vision'],
    keywords: ['kiosk', 'pay', 'payment', 'upi', 'scan and pay', 'scan qr', 'qr code', 'scan to pay', 'button', 'touchscreen', 'atm', 'भुगतान', 'पैसे', 'पेमेंट'] },
  { id: 'sound', title: 'Sound alerts', blurb: 'Horns, sirens, alarms, doorbell and your name', icon: 'bell', tone: 'hearing', group: 'Hear', for: ['hearing'],
    keywords: ['sound', 'listen', 'horn', 'siren', 'alarm', 'doorbell', 'knock', 'name', 'आवाज़', 'हॉर्न', 'सायरन', 'सुनो'] },
  { id: 'talk', title: 'Talk', blurb: 'Live captions, phrase board and sign recognition', icon: 'chat', tone: 'hearing', group: 'Hear', for: ['hearing'],
    keywords: ['talk', 'conversation', 'caption', 'captions', 'sign', 'signing', 'isl', 'doctor', 'clinic', 'बात', 'संकेत', 'इशारा'] },
  { id: 'media', title: 'Signed media', blurb: 'Captions plus ISL clips for classes and news', icon: 'video', tone: 'hearing', group: 'Hear', for: ['hearing'],
    keywords: ['video', 'lesson', 'news', 'media', 'subtitle', 'sign dictionary', 'वीडियो'] },
  { id: 'class', title: 'Classroom', blurb: 'Teacher captions, signs, the board and notes', icon: 'book', tone: 'hearing', group: 'Hear', for: ['hearing', 'vision'],
    keywords: ['class', 'classroom', 'teacher', 'lecture', 'board', 'blackboard', 'whiteboard', 'notes', 'student', 'कक्षा', 'बोर्ड'] },
  { id: 'control', title: 'Hands-free', blurb: 'Head pointer, face gestures and voice', icon: 'cursor', tone: 'movement', group: 'Move', for: ['mobility'],
    keywords: ['hands free', 'hands-free', 'head', 'face control', 'control', 'gesture', 'pointer', 'cursor', 'नियंत्रण', 'सिर'] },
  { id: 'routes', title: 'Routes & hazards', blurb: 'Accessible routing and a shared hazard map', icon: 'map', tone: 'movement', group: 'Move', for: ['mobility', 'vision'],
    keywords: ['route', 'routes', 'map', 'navigate', 'wheelchair', 'hazard', 'kerb', 'ramp', 'directions', 'नक्शा', 'रास्ता दिखाओ', 'व्हीलचेयर'] },
  { id: 'braille', title: 'Braille', blurb: 'Read by touch and vibration', icon: 'dots', tone: 'touch', group: 'Touch', for: ['vision', 'hearing'],
    keywords: ['braille', 'touch', 'tactile', 'vibration', 'ब्रेल', 'छूकर'] }
];

export function toolById(id: string) { return TOOLS.find((t) => t.id === id); }

/** Profile-based suggestions for the home screen ("For you"). */
export function recommended(needs: Need[]): Tool[] {
  const v = needs.includes('vision');
  const h = needs.includes('hearing');
  const m = needs.includes('mobility');
  let ids: string[];
  if (v && h) ids = ['guide', 'sound', 'braille'];
  else if (v && m) ids = ['guide', 'routes', 'control'];
  else if (h && m) ids = ['sound', 'talk', 'control'];
  else if (v) ids = ['guide', 'scene', 'read'];
  else if (h) ids = ['sound', 'talk', 'class'];
  else if (m) ids = ['control', 'routes', 'guide'];
  else ids = ['guide', 'sound', 'control'];
  return ids.map((id) => toolById(id)!);
}
