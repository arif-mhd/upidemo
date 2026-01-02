// src/services/geminiService.js

/**
 * ⚠️ IMPORTANT: YOUR KEY WAS REVOKED because it was leaked in the chat.
 * 1. Go to https://aistudio.google.com/
 * 2. Generate a NEW API Key.
 * 3. Paste it below.
 */
const GEMINI_API_KEY = 'AIzaSyD-t24Of7fDgYittrndgzV7RUPyxWd_XCM';

class GeminiService {
  async findMatches(unmatchedBank, razorpayData, upiData) {
    console.log('🤖 AI Agent starting analysis...');
    
    if (!GEMINI_API_KEY || GEMINI_API_KEY.startsWith('AIza') === false || GEMINI_API_KEY.includes('PASTE_YOUR')) {
      console.error('❌ Invalid API Key format.');
      return [];
    }

    try {
      const prompt = this.buildPrompt(unmatchedBank, razorpayData, upiData);
      const matches = await this.callAPI(prompt);
      return matches;
    } catch (error) {
      console.error('❌ AI Matcher Error:', error.message);
      return [];
    }
  }

  buildPrompt(bankTxns, razorpayTxns, upiTxns) {
    const bankList = bankTxns.slice(0, 10).map((txn, i) => 
      `Index:${i} | Date:${txn.date} | Amt:₹${txn.amount} | Desc:${txn.description.substring(0, 40)}`
    ).join('\n');

    const razorpayList = razorpayTxns.slice(0, 20).map((txn, i) => {
      const net = (txn['Net Amount (INR)'] || '0').toString().replace(/,/g, '');
      return `ID:razorpay_${i} | Net:₹${net} | UTR:${txn['Settlement UTR'] || 'NA'} | Date:${txn['Created At']}`;
    }).join('\n');

    const upiList = upiTxns.slice(0, 20).map((txn, i) => 
      `ID:upi_${i} | Amt:₹${txn['Amount (INR)']} | UTR:${txn['UTR Number']} | Date:${txn['Transaction Date']}`
    ).join('\n');

    return `You are a financial reconciliation expert. Match Bank transactions to Razorpay or UPI records.
    
    RULES:
    1. Bank Amount must match Razorpay NET amount (Razorpay takes ~2% fee).
    2. Bank date is usually 1-2 days after Razorpay date.
    3. If UTR matches, it is a high-confidence match.
    
    DATA:
    BANK:
    ${bankList}
    
    RAZORPAY:
    ${razorpayList}
    
    UPI:
    ${upiList}
    
    Output ONLY valid JSON in this format:
    {"matches": [{"bankId": "index", "matchedId": "id", "confidence": 90, "reasoning": "text"}]}`;
  }

  async callAPI(prompt) {
    // UPDATED MODEL NAME AND ENDPOINT
    const model = 'gemini-2.5-flash'; 
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_API_KEY}`;
    
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: "application/json", // Forces JSON output
          temperature: 0.1,
        }
      })
    });

    const result = await response.json();

    if (!response.ok) {
      // This will log the exact reason Google is rejecting your key or model
      console.error('Google API Error Response:', result);
      throw new Error(result.error?.message || 'API Communication Failed');
    }

    try {
      const aiResponseText = result.candidates[0].content.parts[0].text;
      const parsedData = JSON.parse(aiResponseText);
      return parsedData.matches || [];
    } catch (e) {
      console.error('Failed to parse AI JSON:', e);
      return [];
    }
  }
}

export default new GeminiService();