// Guide Agent's six original stories, ported from modules/extended/StoryContent.kt.
// The native reader credits Kahani for the reading levels and interaction model.
// See licenses/Kahani-MIT.txt and licenses/THIRD_PARTY.md.
export type ReadingLevel = 'short' | 'independent';
export interface ReadingStory { title:string; text:string; level:ReadingLevel }

export const stories: ReadingStory[] = [
  {
    "title": "The little bird",
    "text": "Good morning! Mina sees a little bird outside her window.\nThe bird has a hurt wing. Mina asks her mother for help.\nThey make a warm place for the bird. A doctor checks its wing.\nThe next day, the bird can fly again. Mina smiles and says, thank you.\nEven a small act of kindness can make a big difference.",
    "level": "independent"
  },
  {
    "title": "A new friend at school",
    "text": "Hello! Today, Ravi goes to school.\nHis teacher welcomes a new student. Ravi asks the student to sit with him.\nAt lunch they draw a cat, a dog and a fish.\nRavi says, you are my friend. They go home with happy smiles.\nEveryone deserves a friend who makes them feel welcome.",
    "level": "independent"
  },
  {
    "title": "A quiet good night",
    "text": "The sun goes down. A little dog waits by the door.\nFather and mother take the dog for a short walk.\nThey see a cat sitting under a tree and a bird flying home.\nAt home they read a story together. The child says, good night.\nThe family rests, ready for another lovely day.",
    "level": "independent"
  },
  {
    "title": "मेरा दोस्त",
    "text": "सुबह मीरा स्कूल गई। वहाँ एक नया बच्चा आया था।\nमीरा ने कहा, नमस्ते। दोनों ने साथ में चित्र बनाए।\nछुट्टी के समय उन्होंने अपना खाना बाँटा।\nमीरा ने कहा, धन्यवाद। आज उसे एक नया दोस्त मिला।",
    "level": "short"
  },
  {
    "title": "Who is at school?",
    "text": "Hello! A bird sits by the school. A cat sits by the door. The teacher waves. Hello, teacher!",
    "level": "short"
  },
  {
    "title": "घर की चिड़िया",
    "text": "नमस्ते! घर में एक चिड़िया आई। माँ ने पानी रखा। चिड़िया ने पानी पिया। फिर वह उड़ गई।",
    "level": "short"
  }
];
