// src/services/storageService.js
class StorageService {
  KEYS = {
    BANK_TXNS: 'taxsphere_bank_transactions',
    RAZORPAY_TXNS: 'taxsphere_razorpay_transactions',
    UPI_TXNS: 'taxsphere_upi_transactions',
    MATCHED: 'taxsphere_matched',
    UNMATCHED: 'taxsphere_unmatched',
    AI_SUGGESTIONS: 'taxsphere_ai_suggestions',
    USER_DECISIONS: 'taxsphere_user_decisions'
  };

  saveBankTransactions(txns) {
    localStorage.setItem(this.KEYS.BANK_TXNS, JSON.stringify(txns));
  }

  saveRazorpayTransactions(txns) {
    localStorage.setItem(this.KEYS.RAZORPAY_TXNS, JSON.stringify(txns));
  }

  saveUpiTransactions(txns) {
    localStorage.setItem(this.KEYS.UPI_TXNS, JSON.stringify(txns));
  }

  getBankTransactions() {
    const data = localStorage.getItem(this.KEYS.BANK_TXNS);
    return data ? JSON.parse(data) : [];
  }

  getRazorpayTransactions() {
    const data = localStorage.getItem(this.KEYS.RAZORPAY_TXNS);
    return data ? JSON.parse(data) : [];
  }

  getUpiTransactions() {
    const data = localStorage.getItem(this.KEYS.UPI_TXNS);
    return data ? JSON.parse(data) : [];
  }

  saveMatched(matched) {
    localStorage.setItem(this.KEYS.MATCHED, JSON.stringify(matched));
  }

  getMatched() {
    const data = localStorage.getItem(this.KEYS.MATCHED);
    return data ? JSON.parse(data) : [];
  }

  saveUnmatched(unmatched) {
    localStorage.setItem(this.KEYS.UNMATCHED, JSON.stringify(unmatched));
  }

  getUnmatched() {
    const data = localStorage.getItem(this.KEYS.UNMATCHED);
    return data ? JSON.parse(data) : { bank: [], razorpay: [], upi: [] };
  }

  saveAISuggestions(suggestions) {
    localStorage.setItem(this.KEYS.AI_SUGGESTIONS, JSON.stringify(suggestions));
  }

  getAISuggestions() {
    const data = localStorage.getItem(this.KEYS.AI_SUGGESTIONS);
    return data ? JSON.parse(data) : [];
  }

  saveUserDecision(decision) {
    const decisions = this.getUserDecisions();
    decisions.push({
      ...decision,
      timestamp: new Date().toISOString()
    });
    localStorage.setItem(this.KEYS.USER_DECISIONS, JSON.stringify(decisions));
  }

  getUserDecisions() {
    const data = localStorage.getItem(this.KEYS.USER_DECISIONS);
    return data ? JSON.parse(data) : [];
  }

  clearAll() {
    Object.values(this.KEYS).forEach(key => {
      localStorage.removeItem(key);
    });
  }

  getStats() {
    const matched = this.getMatched();
    const unmatched = this.getUnmatched();
    const total = matched.length + 
                  unmatched.bank.length + 
                  unmatched.razorpay.length + 
                  unmatched.upi.length;
    
    return {
      total,
      matched: matched.length,
      unmatched: unmatched.bank.length + unmatched.razorpay.length + unmatched.upi.length,
      matchRate: total > 0 ? ((matched.length / total) * 100).toFixed(1) : 0
    };
  }
}

export default new StorageService();
