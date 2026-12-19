/**
 * Translations keyed by the English text (gettext style): a string without an entry is shown in English, so
 * screens can be translated step by step without breaking anything.
 *
 * Coverage today: navigation, the report-an-issue flow (steps, photo insights, emergency / offline / live
 * notices) and the language switcher. Translations were written for this project and should be reviewed by
 * native speakers before a public launch.
 */
export const LANGUAGES = [
  { code: 'en', label: 'English', speech: 'en-IN' },
  { code: 'hi', label: 'हिन्दी', speech: 'hi-IN' },
  { code: 'te', label: 'తెలుగు', speech: 'te-IN' },
]

export const MESSAGES = {
  hi: {
    Dashboard: 'डैशबोर्ड',
    Home: 'होम',
    'Report an issue': 'समस्या दर्ज करें',
    Report: 'दर्ज करें',
    'My complaints': 'मेरी शिकायतें',
    Complaints: 'शिकायतें',
    Feedback: 'प्रतिक्रिया',
    Notifications: 'सूचनाएँ',
    Alerts: 'सूचनाएँ',
    Profile: 'प्रोफ़ाइल',
    'Assigned complaints': 'सौंपी गई शिकायतें',
    Language: 'भाषा',
    Photo: 'फ़ोटो',
    Details: 'विवरण',
    Location: 'स्थान',
    Review: 'जाँच',
    'Add a photo of the problem': 'समस्या की फ़ोटो जोड़ें',
    'A clear photo lets the AI identify the issue and helps the officer find it on site.':
      'साफ़ फ़ोटो से AI समस्या पहचानता है और अधिकारी को मौके पर उसे ढूँढने में मदद मिलती है।',
    'Describe what is wrong': 'बताइए क्या गड़बड़ है',
    'A few sentences are enough. Say what you see and why it is a problem.':
      'कुछ वाक्य काफ़ी हैं। बताइए आप क्या देख रहे हैं और यह समस्या क्यों है।',
    'Mark where it is': 'जगह चिह्नित करें',
    'Drop the pin on the exact spot. The address is filled in from the map.':
      'पिन को सही जगह पर रखें। पता नक्शे से भर दिया जाता है।',
    'Check and submit': 'जाँचें और भेजें',
    'Make sure everything is right. The AI analyses the report as soon as you submit.':
      'सब कुछ सही है, यह देख लें। भेजते ही AI रिपोर्ट का विश्लेषण करता है।',
    Continue: 'आगे बढ़ें',
    'Continue without a photo': 'फ़ोटो के बिना आगे बढ़ें',
    Back: 'पीछे',
    'Analyze & Submit': 'विश्लेषण करें और भेजें',
    'Step {n} of {total}': 'चरण {n} / {total}',
    'Issue & place': 'समस्या और जगह',
    'What is wrong, and where': 'क्या गड़बड़ है, और कहाँ',
    'A sentence about the problem, then drop the pin on the exact spot.':
      'समस्या के बारे में एक वाक्य लिखें, फिर पिन को सही जगह पर रखें।',
    Submit: 'भेजें',
    'The AI analyses the report as soon as you submit.': 'भेजते ही AI रिपोर्ट का विश्लेषण करता है।',
    'Where is it?': 'यह कहाँ है?',
    Today: 'आज',
    Jobs: 'काम',
    Map: 'नक्शा',
    'This looks dangerous': 'यह ख़तरनाक लगता है',
    'If anyone is in danger, call 112 now.': 'अगर किसी की जान को ख़तरा है, तो अभी 112 पर कॉल करें।',
    'Please take the photo again': 'कृपया फ़ोटो दोबारा लें',
    'The photo could be clearer': 'फ़ोटो और साफ़ हो सकती है',
    'Also in this photo': 'इस फ़ोटो में यह भी है',
    'More photos': 'और फ़ोटो',
    'Me too': 'मेरे साथ भी',
    Confirmed: 'पुष्टि हो गई',
    'Speak': 'बोलें',
    'Stop': 'रोकें',
    'Listening…': 'सुन रहे हैं…',
    Live: 'लाइव',
    Updating: 'अपडेट हो रहा है',
    Offline: 'ऑफ़लाइन',
    'Saved on this device': 'इस डिवाइस पर सहेजा गया',
    'No connection right now. The report is sent automatically when you are back online.':
      'अभी इंटरनेट नहीं है। ऑनलाइन होते ही रिपोर्ट अपने-आप भेज दी जाएगी।',
    'Send now': 'अभी भेजें',
    'What is the problem?': 'समस्या क्या है?',
    Category: 'श्रेणी',
    'When did you notice it?': 'आपने यह कब देखा?',
  },
  te: {
    Dashboard: 'డాష్‌బోర్డ్',
    Home: 'హోమ్',
    'Report an issue': 'సమస్యను నివేదించండి',
    Report: 'నివేదించు',
    'My complaints': 'నా ఫిర్యాదులు',
    Complaints: 'ఫిర్యాదులు',
    Feedback: 'అభిప్రాయం',
    Notifications: 'నోటిఫికేషన్లు',
    Alerts: 'హెచ్చరికలు',
    Profile: 'ప్రొఫైల్',
    'Assigned complaints': 'కేటాయించిన ఫిర్యాదులు',
    Language: 'భాష',
    Photo: 'ఫోటో',
    Details: 'వివరాలు',
    Location: 'ప్రదేశం',
    Review: 'సమీక్ష',
    'Add a photo of the problem': 'సమస్య ఫోటోను జోడించండి',
    'A clear photo lets the AI identify the issue and helps the officer find it on site.':
      'స్పష్టమైన ఫోటోతో AI సమస్యను గుర్తిస్తుంది, అధికారి అక్కడికక్కడే కనుగొనడానికి సహాయపడుతుంది.',
    'Describe what is wrong': 'ఏమి తప్పుగా ఉందో వివరించండి',
    'A few sentences are enough. Say what you see and why it is a problem.':
      'కొన్ని వాక్యాలు చాలు. మీరు ఏమి చూస్తున్నారో, అది ఎందుకు సమస్యో చెప్పండి.',
    'Mark where it is': 'అది ఎక్కడ ఉందో గుర్తించండి',
    'Drop the pin on the exact spot. The address is filled in from the map.':
      'పిన్‌ను సరైన స్థలంలో ఉంచండి. చిరునామా మ్యాప్ నుండి నింపబడుతుంది.',
    'Check and submit': 'తనిఖీ చేసి పంపండి',
    'Make sure everything is right. The AI analyses the report as soon as you submit.':
      'అన్నీ సరిగ్గా ఉన్నాయో చూసుకోండి. మీరు పంపిన వెంటనే AI నివేదికను విశ్లేషిస్తుంది.',
    Continue: 'కొనసాగించండి',
    'Continue without a photo': 'ఫోటో లేకుండా కొనసాగించండి',
    Back: 'వెనుకకు',
    'Analyze & Submit': 'విశ్లేషించి పంపండి',
    'Step {n} of {total}': 'దశ {n} / {total}',
    'Issue & place': 'సమస్య మరియు ప్రదేశం',
    'What is wrong, and where': 'ఏమి సమస్య, ఎక్కడ',
    'A sentence about the problem, then drop the pin on the exact spot.':
      'సమస్య గురించి ఒక వాక్యం రాయండి, తర్వాత పిన్‌ను సరైన చోట ఉంచండి.',
    Submit: 'పంపండి',
    'The AI analyses the report as soon as you submit.': 'మీరు పంపిన వెంటనే AI నివేదికను విశ్లేషిస్తుంది.',
    'Where is it?': 'ఇది ఎక్కడ ఉంది?',
    Today: 'ఈ రోజు',
    Jobs: 'పనులు',
    Map: 'మ్యాప్',
    'This looks dangerous': 'ఇది ప్రమాదకరంగా ఉంది',
    'If anyone is in danger, call 112 now.': 'ఎవరైనా ప్రమాదంలో ఉంటే, వెంటనే 112కి కాల్ చేయండి.',
    'Please take the photo again': 'దయచేసి ఫోటోను మళ్లీ తీయండి',
    'The photo could be clearer': 'ఫోటో ఇంకా స్పష్టంగా ఉండవచ్చు',
    'Also in this photo': 'ఈ ఫోటోలో ఇవి కూడా ఉన్నాయి',
    'More photos': 'మరిన్ని ఫోటోలు',
    'Me too': 'నాకూ ఇదే సమస్య',
    Confirmed: 'నిర్ధారించబడింది',
    'Speak': 'మాట్లాడండి',
    'Stop': 'ఆపండి',
    'Listening…': 'వింటోంది…',
    Live: 'లైవ్',
    Updating: 'నవీకరిస్తోంది',
    Offline: 'ఆఫ్‌లైన్',
    'Saved on this device': 'ఈ పరికరంలో సేవ్ చేయబడింది',
    'No connection right now. The report is sent automatically when you are back online.':
      'ప్రస్తుతం కనెక్షన్ లేదు. మీరు ఆన్‌లైన్‌కి రాగానే నివేదిక ఆటోమేటిక్‌గా పంపబడుతుంది.',
    'Send now': 'ఇప్పుడే పంపండి',
    'What is the problem?': 'సమస్య ఏమిటి?',
    Category: 'వర్గం',
    'When did you notice it?': 'మీరు దీన్ని ఎప్పుడు గమనించారు?',
  },
}

export function translate(language, text, vars) {
  const template = (language !== 'en' && MESSAGES[language]?.[text]) || text
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match))
}
