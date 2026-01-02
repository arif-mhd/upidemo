// UnmatchedAnalyzer.jsx
import React, { useState, useEffect } from 'react';
import storageService from '../services/storageService';
import './UnmatchedAnalyzer.css';

function UnmatchedAnalyzer() {
  const [analysis, setAnalysis] = useState(null);
  const [selectedIssue, setSelectedIssue] = useState(null);
  const [examples, setExamples] = useState([]);

  useEffect(() => {
    analyzeUnmatched();
  }, []);

  const analyzeUnmatched = () => {
    const bank = storageService.getBankTransactions();
    const razorpay = storageService.getRazorpayTransactions();
    const upi = storageService.getUpiTransactions();
    const matched = storageService.getMatched();
    const unmatched = storageService.getUnmatched();

    // Run comprehensive analysis
    const result = {
      // Amount-related issues
      amountIssues: findAmountIssues(unmatched, bank, razorpay, upi),
      
      // Time-related issues
      timeIssues: findTimeIssues(unmatched, bank, razorpay, upi),
      
      // Description/UTR issues
      descriptionIssues: findDescriptionIssues(unmatched, bank, razorpay, upi),
      
      // Missing data issues
      missingDataIssues: findMissingData(unmatched, bank, razorpay, upi),
      
      // Statistics
      stats: {
        totalBank: bank.length,
        totalRazorpay: razorpay.length,
        totalUpi: upi.length,
        matched: matched.length,
        unmatchedBank: unmatched.bank?.length || 0,
        unmatchedRazorpay: unmatched.razorpay?.length || 0,
        unmatchedUpi: unmatched.upi?.length || 0,
      }
    };

    setAnalysis(result);
  };

  // ========== ANALYSIS FUNCTIONS ==========

  const findAmountIssues = (unmatched, bank, razorpay, upi) => {
    const issues = {
      feeDiscrepancies: [],
      roundingIssues: [],
      partialPayments: [],
      multipleForSameAmount: []
    };

    // Check each unmatched bank transaction
    unmatched.bank?.forEach(bankTxn => {
      const amount = parseFloat(bankTxn.depositAmount || bankTxn.amount);

      // Look for Razorpay with close amounts (fee calculation)
      razorpay.forEach(rzp => {
        const grossAmount = parseFloat(rzp.amount);
        const netAmount = parseFloat(rzp.netAmount);
        
        // Check if bank amount matches net amount (after fees)
        const diff = Math.abs(amount - netAmount);
        const percentDiff = (diff / netAmount) * 100;

        if (percentDiff < 3 && percentDiff > 0) {
          issues.feeDiscrepancies.push({
            bankTxn,
            razorpayTxn: rzp,
            bankAmount: amount,
            razorpayNet: netAmount,
            razorpayGross: grossAmount,
            difference: diff,
            percentDiff: percentDiff.toFixed(2),
            likelyReason: 'Razorpay fee/tax calculation mismatch'
          });
        }

        // Check for rounding issues
        if (diff < 1 && diff > 0) {
          issues.roundingIssues.push({
            bankTxn,
            razorpayTxn: rzp,
            difference: diff.toFixed(2),
            likelyReason: 'Rounding difference (less than ₹1)'
          });
        }
      });

      // Check for multiple Razorpay transactions with same amount
      const sameAmountRzp = razorpay.filter(rzp => 
        Math.abs(parseFloat(rzp.netAmount) - amount) < 0.5
      );

      if (sameAmountRzp.length > 1) {
        issues.multipleForSameAmount.push({
          bankTxn,
          bankAmount: amount,
          matchingRazorpay: sameAmountRzp,
          count: sameAmountRzp.length,
          likelyReason: 'Multiple Razorpay transactions with same net amount - need additional matching criteria'
        });
      }

      // Check for partial payments (amount is fraction of expected)
      razorpay.forEach(rzp => {
        const netAmount = parseFloat(rzp.netAmount);
        const ratio = amount / netAmount;
        
        if (ratio > 0.4 && ratio < 0.6) {
          issues.partialPayments.push({
            bankTxn,
            razorpayTxn: rzp,
            bankAmount: amount,
            razorpayNet: netAmount,
            ratio: (ratio * 100).toFixed(1),
            likelyReason: 'Partial payment (approximately 50%)'
          });
        }
      });
    });

    return issues;
  };

  const findTimeIssues = (unmatched, bank, razorpay, upi) => {
    const issues = {
      settlementDelays: [],
      weekendDelays: [],
      crossDayTransactions: [],
      significantDelays: []
    };

    unmatched.bank?.forEach(bankTxn => {
      const bankDate = new Date(bankTxn.date);

      // Check Razorpay settlement timing
      razorpay.forEach(rzp => {
        const createdDate = new Date(rzp.createdAt);
        const settlementDate = rzp.settlementDate ? new Date(rzp.settlementDate) : null;
        
        // Check if bank date matches settlement date
        if (settlementDate) {
          const daysDiff = Math.abs((bankDate - settlementDate) / (1000 * 60 * 60 * 24));
          
          if (daysDiff <= 2 && Math.abs(parseFloat(bankTxn.depositAmount) - parseFloat(rzp.netAmount)) < 1) {
            issues.settlementDelays.push({
              bankTxn,
              razorpayTxn: rzp,
              bankDate: bankTxn.date,
              razorpayCreated: rzp.createdAt,
              razorpaySettlement: rzp.settlementDate,
              daysDifference: daysDiff.toFixed(1),
              likelyReason: 'Normal settlement delay (T+1 or T+2)'
            });
          }
        }

        // Check for weekend delays
        const bankDay = bankDate.getDay();
        const createdDay = createdDate.getDay();
        
        if ((createdDay === 5 || createdDay === 6) && bankDay === 1) {
          // Payment on Friday/Saturday, settled on Monday
          issues.weekendDelays.push({
            bankTxn,
            razorpayTxn: rzp,
            paymentDay: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][createdDay],
            settlementDay: 'Monday',
            likelyReason: 'Weekend delay - no banking on Sat/Sun'
          });
        }

        // Check for transactions crossing midnight
        const timeDiff = Math.abs(bankDate - createdDate) / (1000 * 60 * 60);
        if (timeDiff > 22 && timeDiff < 26) {
          issues.crossDayTransactions.push({
            bankTxn,
            razorpayTxn: rzp,
            hoursDifference: timeDiff.toFixed(1),
            likelyReason: 'Transaction near midnight - crossed to next day'
          });
        }

        // Significant delays (more than 3 days)
        if (settlementDate) {
          const delayDays = (bankDate - settlementDate) / (1000 * 60 * 60 * 24);
          if (delayDays > 3) {
            issues.significantDelays.push({
              bankTxn,
              razorpayTxn: rzp,
              delayDays: delayDays.toFixed(1),
              likelyReason: 'Unusual delay - might be holiday, bank issue, or different transaction'
            });
          }
        }
      });
    });

    return issues;
  };

  const findDescriptionIssues = (unmatched, bank, razorpay, upi) => {
    const issues = {
      truncatedDescriptions: [],
      missingUTR: [],
      utrMismatch: [],
      encodingIssues: [],
      noKeywords: []
    };

    unmatched.bank?.forEach(bankTxn => {
      const desc = bankTxn.description || '';
      const bankUTR = bankTxn.referenceNumber || extractUTRFromDescription(desc);

      // Check for truncated descriptions (usually 50-60 chars max)
      if (desc.length >= 50 && !desc.includes('...')) {
        issues.truncatedDescriptions.push({
          bankTxn,
          description: desc,
          length: desc.length,
          likelyReason: 'Bank may have truncated description - missing full details'
        });
      }

      // Check for missing UTR in bank statement
      if (!bankUTR || bankUTR.length < 10) {
        issues.missingUTR.push({
          bankTxn,
          description: desc,
          extractedUTR: bankUTR,
          likelyReason: 'Cannot extract valid UTR from bank description'
        });
      }

      // Try to match UTR with Razorpay/UPI
      if (bankUTR) {
        const matchingRzp = razorpay.find(rzp => rzp.settlementUTR === bankUTR);
        const matchingUpi = upi.find(u => u.utrNumber === bankUTR);

        if (!matchingRzp && !matchingUpi) {
          // UTR exists but no match found
          issues.utrMismatch.push({
            bankTxn,
            bankUTR,
            description: desc,
            likelyReason: 'UTR found in bank but not in Razorpay/UPI data - might be manual deposit or different source'
          });
        }
      }

      // Check for encoding issues (special characters, different formats)
      if (desc.includes('?') || desc.includes('�') || /[^\x00-\x7F]/.test(desc)) {
        issues.encodingIssues.push({
          bankTxn,
          description: desc,
          likelyReason: 'Special characters or encoding issues in description'
        });
      }

      // Check if description has any useful keywords
      const keywords = ['UPI', 'RAZORPAY', 'NEFT', 'IMPS', 'RTGS', 'PAYTM', 'PHONEPE', 'GPAY'];
      const hasKeyword = keywords.some(kw => desc.toUpperCase().includes(kw));
      
      if (!hasKeyword && desc.length > 0) {
        issues.noKeywords.push({
          bankTxn,
          description: desc,
          likelyReason: 'No recognizable payment keywords in description - might be manual entry or non-UPI'
        });
      }
    });

    return issues;
  };

  const findMissingData = (unmatched, bank, razorpay, upi) => {
    const issues = {
      bankOnly: [],
      razorpayOnly: [],
      upiOnly: [],
      missingSettlementInfo: [],
      statusIssues: []
    };

    // Transactions only in bank (no corresponding Razorpay/UPI)
    unmatched.bank?.forEach(bankTxn => {
      const amount = parseFloat(bankTxn.depositAmount || bankTxn.amount);
      
      // Check if there's ANY Razorpay or UPI transaction within ±5% amount
      const closeRzp = razorpay.some(rzp => {
        const diff = Math.abs(parseFloat(rzp.netAmount) - amount);
        return (diff / amount) < 0.05;
      });
      
      const closeUpi = upi.some(u => {
        const diff = Math.abs(parseFloat(u.amount) - amount);
        return (diff / amount) < 0.05;
      });

      if (!closeRzp && !closeUpi) {
        issues.bankOnly.push({
          bankTxn,
          amount,
          likelyReason: 'Transaction appears in bank but not in Razorpay/UPI data - might be refund, manual deposit, or other payment gateway'
        });
      }
    });

    // Razorpay transactions with no bank settlement
    unmatched.razorpay?.forEach(rzp => {
      if (!rzp.settlementDate || !rzp.settlementUTR) {
        issues.missingSettlementInfo.push({
          razorpayTxn: rzp,
          missingFields: [
            !rzp.settlementDate ? 'Settlement Date' : null,
            !rzp.settlementUTR ? 'Settlement UTR' : null
          ].filter(Boolean),
          likelyReason: 'Razorpay payment not yet settled - wait for settlement or check status'
        });
      }

      // Check status
      if (rzp.status !== 'captured' && rzp.status !== 'settled') {
        issues.statusIssues.push({
          razorpayTxn: rzp,
          status: rzp.status,
          likelyReason: `Payment status is "${rzp.status}" - might be failed, pending, or refunded`
        });
      }
    });

    // UPI transactions not in bank
    unmatched.upi?.forEach(upiTxn => {
      if (upiTxn.status === 'SUCCESS') {
        const amount = parseFloat(upiTxn.amount);
        
        const closeBank = bank.some(b => {
          const diff = Math.abs(parseFloat(b.depositAmount || b.amount) - amount);
          return (diff / amount) < 0.05;
        });

        if (!closeBank) {
          issues.upiOnly.push({
            upiTxn,
            amount,
            likelyReason: 'UPI shows SUCCESS but not in bank statement - settlement delay or bank reporting issue'
          });
        }
      }
    });

    return issues;
  };

  // Helper function to extract UTR from bank description
  const extractUTRFromDescription = (description) => {
    // Common UTR patterns in Indian banks
    const patterns = [
      /UPI\/(\d{12})/i,           // UPI/123456789012
      /UTR[:\s]*(\d{12})/i,       // UTR: 123456789012
      /REF[:\s]*(\d{12})/i,       // REF: 123456789012
      /(\d{12})/                  // Just 12 digits
    ];

    for (const pattern of patterns) {
      const match = description.match(pattern);
      if (match && match[1]) {
        return match[1];
      }
    }

    return null;
  };

  // ========== RENDER FUNCTIONS ==========

  const renderIssueCategory = (title, issues, count) => {
    if (count === 0) return null;

    return (
      <div className="issue-category">
        <div 
          className="issue-header"
          onClick={() => setSelectedIssue(selectedIssue === title ? null : title)}
        >
          <h3>{title}</h3>
          <span className="issue-count">{count} cases</span>
          <span className="arrow">{selectedIssue === title ? '▼' : '▶'}</span>
        </div>

        {selectedIssue === title && (
          <div className="issue-details">
            {Object.entries(issues).map(([key, items]) => {
              if (!items || items.length === 0) return null;

              return (
                <div key={key} className="issue-subtype">
                  <h4>{formatIssueKey(key)} ({items.length})</h4>
                  <div className="issue-examples">
                    {items.slice(0, 3).map((item, idx) => (
                      <div key={idx} className="example-card">
                        <pre>{JSON.stringify(item, null, 2)}</pre>
                      </div>
                    ))}
                    {items.length > 3 && (
                      <p className="more-examples">+ {items.length - 3} more examples</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const formatIssueKey = (key) => {
    return key
      .replace(/([A-Z])/g, ' $1')
      .replace(/^./, str => str.toUpperCase());
  };

  const getTotalIssueCount = (issues) => {
    return Object.values(issues).reduce((sum, arr) => sum + (arr?.length || 0), 0);
  };

  if (!analysis) {
    return <div className="loading">Analyzing unmatched transactions...</div>;
  }

  const totalIssues = 
    getTotalIssueCount(analysis.amountIssues) +
    getTotalIssueCount(analysis.timeIssues) +
    getTotalIssueCount(analysis.descriptionIssues) +
    getTotalIssueCount(analysis.missingDataIssues);

  return (
    <div className="unmatched-analyzer">
      <div className="analyzer-header">
        <h2>🔍 Unmatched Transaction Analysis</h2>
        <p>Deep dive into why transactions aren't matching</p>
      </div>

      {/* Summary Stats */}
      <div className="summary-stats">
        <div className="stat-box">
          <h3>Total Unmatched</h3>
          <p className="big-number">
            {analysis.stats.unmatchedBank + analysis.stats.unmatchedRazorpay + analysis.stats.unmatchedUpi}
          </p>
        </div>
        <div className="stat-box">
          <h3>Issues Found</h3>
          <p className="big-number warning">{totalIssues}</p>
        </div>
        <div className="stat-box">
          <h3>Match Rate</h3>
          <p className="big-number">
            {((analysis.stats.matched / (analysis.stats.matched + analysis.stats.unmatchedBank)) * 100).toFixed(1)}%
          </p>
        </div>
      </div>

      {/* Issue Categories */}
      <div className="issues-container">
        {renderIssueCategory(
          '💰 Amount-Related Issues',
          analysis.amountIssues,
          getTotalIssueCount(analysis.amountIssues)
        )}

        {renderIssueCategory(
          '⏰ Time-Related Issues',
          analysis.timeIssues,
          getTotalIssueCount(analysis.timeIssues)
        )}

        {renderIssueCategory(
          '📝 Description/UTR Issues',
          analysis.descriptionIssues,
          getTotalIssueCount(analysis.descriptionIssues)
        )}

        {renderIssueCategory(
          '❓ Missing Data Issues',
          analysis.missingDataIssues,
          getTotalIssueCount(analysis.missingDataIssues)
        )}
      </div>

      {/* Action Recommendations */}
      <div className="recommendations">
        <h3>🎯 Recommended Actions</h3>
        <ul>
          {getTotalIssueCount(analysis.amountIssues.feeDiscrepancies) > 0 && (
            <li>✅ Implement fee-aware matching: Compare bank amounts with Razorpay netAmount instead of gross amount</li>
          )}
          {getTotalIssueCount(analysis.timeIssues.settlementDelays) > 0 && (
            <li>✅ Expand time window: Allow T+1 to T+2 day matching for settlements</li>
          )}
          {getTotalIssueCount(analysis.descriptionIssues.missingUTR) > 0 && (
            <li>✅ Improve UTR extraction: Use multiple regex patterns for different bank formats</li>
          )}
          {getTotalIssueCount(analysis.amountIssues.multipleForSameAmount) > 0 && (
            <li>✅ Add secondary matching: Use time + description + amount together</li>
          )}
          {getTotalIssueCount(analysis.missingDataIssues.missingSettlementInfo) > 0 && (
            <li>⚠️ Data quality issue: Some Razorpay transactions missing settlement info - check Razorpay export settings</li>
          )}
        </ul>
      </div>
    </div>
  );
}

export default UnmatchedAnalyzer;