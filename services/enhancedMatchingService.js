// enhancedMatchingService.js
class EnhancedMatchingService {
  
  // ========== AMOUNT MATCHING ==========
  
  matchByAmountWithFees(bankTxn, razorpayTxn) {
    const bankAmount = parseFloat(bankTxn.depositAmount || bankTxn.amount);
    const rzpNetAmount = parseFloat(razorpayTxn.netAmount);
    const rzpGrossAmount = parseFloat(razorpayTxn.amount);
    
    // Direct net amount match
    if (Math.abs(bankAmount - rzpNetAmount) < 0.5) {
      return {
        matched: true,
        confidence: 95,
        method: 'exact_net_amount',
        details: `Bank ₹${bankAmount} = Razorpay net ₹${rzpNetAmount}`
      };
    }
    
    // Match within 2% (accounting for fee variations)
    const percentDiff = Math.abs((bankAmount - rzpNetAmount) / rzpNetAmount) * 100;
    if (percentDiff < 2) {
      return {
        matched: true,
        confidence: 85,
        method: 'net_amount_with_tolerance',
        details: `Bank ₹${bankAmount} ≈ Razorpay net ₹${rzpNetAmount} (${percentDiff.toFixed(2)}% diff)`
      };
    }
    
    // Check if bank amount matches gross (rare, but happens with some gateways)
    if (Math.abs(bankAmount - rzpGrossAmount) < 0.5) {
      return {
        matched: true,
        confidence: 70,
        method: 'gross_amount_match',
        details: `Bank ₹${bankAmount} = Razorpay gross ₹${rzpGrossAmount} (unusual - check fee setup)`,
        warning: 'Bank showing gross amount instead of net - verify with bank'
      };
    }
    
    return { matched: false };
  }
  
  // ========== TIME MATCHING ==========
  
  matchByTimeWithSettlementDelay(bankTxn, razorpayTxn) {
    const bankDate = new Date(bankTxn.date);
    const rzpCreatedDate = new Date(razorpayTxn.createdAt);
    const rzpSettlementDate = razorpayTxn.settlementDate ? 
      new Date(razorpayTxn.settlementDate) : null;
    
    // Best case: settlement date matches bank date
    if (rzpSettlementDate) {
      const settlementDiff = Math.abs(bankDate - rzpSettlementDate) / (1000 * 60 * 60 * 24);
      
      if (settlementDiff < 1) {
        return {
          matched: true,
          confidence: 95,
          method: 'settlement_date_match',
          details: `Bank date ${bankTxn.date} matches Razorpay settlement ${razorpayTxn.settlementDate}`
        };
      }
      
      if (settlementDiff <= 2) {
        return {
          matched: true,
          confidence: 80,
          method: 'settlement_date_near',
          details: `Bank date within ${settlementDiff.toFixed(1)} days of settlement`
        };
      }
    }
    
    // Fallback: check created date + typical settlement delay (T+1 to T+2)
    const daysDiff = (bankDate - rzpCreatedDate) / (1000 * 60 * 60 * 24);
    
    if (daysDiff >= 1 && daysDiff <= 2.5) {
      return {
        matched: true,
        confidence: 75,
        method: 'typical_settlement_window',
        details: `Bank date ${daysDiff.toFixed(1)} days after payment (normal T+1/T+2)`
      };
    }
    
    // Handle weekend delays
    const rzpDay = rzpCreatedDate.getDay();
    const bankDay = bankDate.getDay();
    
    if ((rzpDay === 5 || rzpDay === 6) && bankDay === 1 && daysDiff <= 3) {
      return {
        matched: true,
        confidence: 85,
        method: 'weekend_settlement',
        details: `Payment on ${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][rzpDay]}, settled Monday (weekend delay)`
      };
    }
    
    return { matched: false };
  }
  
  // ========== UTR MATCHING ==========
  
  extractAndMatchUTR(bankTxn, razorpayTxn, upiTxn) {
    const bankDesc = bankTxn.description || '';
    const bankRef = bankTxn.referenceNumber;
    
    // Multiple patterns to extract UTR from bank description
    const utrPatterns = [
      /UPI\/(\d{12})/i,
      /UTR[:\s-]*(\d{12})/i,
      /REF[:\s-]*(\d{12})/i,
      /\b(\d{12})\b/g,  // Any 12-digit number
      /[:/](\d{12})[:/]/,  // Between separators
    ];
    
    const extractedUTRs = new Set();
    
    // Try reference number first
    if (bankRef && /^\d{12}$/.test(bankRef)) {
      extractedUTRs.add(bankRef);
    }
    
    // Extract from description
    for (const pattern of utrPatterns) {
      const matches = bankDesc.matchAll(pattern);
      for (const match of matches) {
        if (match[1] && match[1].length === 12) {
          extractedUTRs.add(match[1]);
        }
      }
    }
    
    // Check against Razorpay settlement UTR
    if (razorpayTxn?.settlementUTR) {
      for (const utr of extractedUTRs) {
        if (utr === razorpayTxn.settlementUTR) {
          return {
            matched: true,
            confidence: 98,
            method: 'utr_exact_match',
            utr: utr,
            details: `UTR ${utr} matches Razorpay settlement`
          };
        }
      }
    }
    
    // Check against UPI transaction UTR
    if (upiTxn?.utrNumber) {
      for (const utr of extractedUTRs) {
        if (utr === upiTxn.utrNumber) {
          return {
            matched: true,
            confidence: 98,
            method: 'utr_exact_match',
            utr: utr,
            details: `UTR ${utr} matches UPI transaction`
          };
        }
      }
    }
    
    return { 
      matched: false, 
      extractedUTRs: Array.from(extractedUTRs),
      note: extractedUTRs.size > 0 ? 
        `Found UTRs but no match: ${Array.from(extractedUTRs).join(', ')}` : 
        'No UTR found in bank description'
    };
  }
  
  // ========== COMBINED MATCHING ==========
  
  comprehensiveMatch(bankTxn, razorpayTxn, upiTxn) {
    const results = {
      amountMatch: null,
      timeMatch: null,
      utrMatch: null,
      overallConfidence: 0,
      matched: false,
      reasoning: []
    };
    
    // Check amount
    if (razorpayTxn) {
      results.amountMatch = this.matchByAmountWithFees(bankTxn, razorpayTxn);
      if (results.amountMatch.matched) {
        results.overallConfidence += results.amountMatch.confidence * 0.4; // 40% weight
        results.reasoning.push(results.amountMatch.details);
      }
    }
    
    // Check time
    if (razorpayTxn) {
      results.timeMatch = this.matchByTimeWithSettlementDelay(bankTxn, razorpayTxn);
      if (results.timeMatch.matched) {
        results.overallConfidence += results.timeMatch.confidence * 0.3; // 30% weight
        results.reasoning.push(results.timeMatch.details);
      }
    }
    
    // Check UTR
    results.utrMatch = this.extractAndMatchUTR(bankTxn, razorpayTxn, upiTxn);
    if (results.utrMatch.matched) {
      results.overallConfidence += results.utrMatch.confidence * 0.3; // 30% weight
      results.reasoning.push(results.utrMatch.details);
    }
    
    // Determine if overall match
    results.matched = results.overallConfidence >= 60;
    
    // Adjust confidence based on number of matching factors
    const matchingFactors = [
      results.amountMatch?.matched,
      results.timeMatch?.matched,
      results.utrMatch?.matched
    ].filter(Boolean).length;
    
    if (matchingFactors === 3) {
      results.overallConfidence = Math.min(100, results.overallConfidence + 10);
      results.reasoning.push('✅ All three factors match - high confidence');
    } else if (matchingFactors === 2) {
      results.reasoning.push('⚠️ Two factors match - medium confidence');
    } else if (matchingFactors === 1) {
      results.reasoning.push('⚠️ Only one factor matches - low confidence');
    }
    
    return results;
  }
  
  // ========== BATCH PROCESSING ==========
  
  matchAllTransactions(bankTxns, razorpayTxns, upiTxns) {
    const matches = [];
    const unmatched = {
      bank: [],
      razorpay: [...razorpayTxns],
      upi: [...upiTxns]
    };
    
    // For each bank transaction (truth table)
    for (const bankTxn of bankTxns) {
      let bestMatch = null;
      let bestConfidence = 0;
      
      // Try to match with Razorpay
      for (let i = 0; i < unmatched.razorpay.length; i++) {
        const rzp = unmatched.razorpay[i];
        
        // Find matching UPI transaction if exists
        const matchingUpi = unmatched.upi.find(u => 
          u.utrNumber === rzp.settlementUTR
        );
        
        const result = this.comprehensiveMatch(bankTxn, rzp, matchingUpi);
        
        if (result.matched && result.overallConfidence > bestConfidence) {
          bestMatch = {
            bankTxn,
            razorpayTxn: rzp,
            upiTxn: matchingUpi || null,
            ...result
          };
          bestConfidence = result.overallConfidence;
        }
      }
      
      if (bestMatch) {
        matches.push(bestMatch);
        // Remove from unmatched
        unmatched.razorpay = unmatched.razorpay.filter(
          r => r.paymentId !== bestMatch.razorpayTxn.paymentId
        );
        if (bestMatch.upiTxn) {
          unmatched.upi = unmatched.upi.filter(
            u => u.upiTransactionId !== bestMatch.upiTxn.upiTransactionId
          );
        }
      } else {
        unmatched.bank.push(bankTxn);
      }
    }
    
    return {
      matches,
      unmatched,
      stats: {
        total: bankTxns.length,
        matched: matches.length,
        unmatchedBank: unmatched.bank.length,
        unmatchedRazorpay: unmatched.razorpay.length,
        unmatchedUpi: unmatched.upi.length,
        matchRate: ((matches.length / bankTxns.length) * 100).toFixed(1)
      }
    };
  }
}

export default new EnhancedMatchingService();