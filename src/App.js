import React, { useState, useEffect } from 'react';
import './App.css';
import { Upload, FileText, CheckCircle, XCircle, AlertCircle, TrendingUp, Building2, CreditCard, Smartphone, Link, Trash2, Camera, Eye, Edit } from 'lucide-react';
import Papa from 'papaparse';
import Tesseract from 'tesseract.js';
import * as pdfjsLib from 'pdfjs-dist';
import Fuzzysort from 'fuzzysort';
import TestAnalyzer from './TestAnalyzer';
import './App.css';
import geminiService from './services/geminiService';

// Use matching CDN version
pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js`;

function App() {
  const [files, setFiles] = useState({
    bank: null,
    razorpay: null,
    directUpi: null
  });
  
  const [parsedData, setParsedData] = useState({
    bank: [],
    razorpay: [],
    directUpi: []
  });

  // Add these with your other state variables
const [aiProcessing, setAiProcessing] = useState(false);
const [aiMatches, setAiMatches] = useState([]);
  
  const [reconciliationResults, setReconciliationResults] = useState(null);
  const [manualMatches, setManualMatches] = useState([]);
  const [selectedBankTxn, setSelectedBankTxn] = useState(null);
  const [selectedPaymentTxn, setSelectedPaymentTxn] = useState(null);
  const [activeTab, setActiveTab] = useState('upload');
  const [loading, setLoading] = useState(false);

  // OCR State Variables
  const [ocrFile, setOcrFile] = useState(null);
  const [ocrProcessing, setOcrProcessing] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(0);
  const [extractedText, setExtractedText] = useState('');
  const [parsedTransactions, setParsedTransactions] = useState([]);
  const [showOcrPreview, setShowOcrPreview] = useState(false);

  // Save/Load State
  const [savedReconciliations, setSavedReconciliations] = useState([]);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [reconciliationName, setReconciliationName] = useState('');

  // Manual Review State
  const [manualReviewQueue, setManualReviewQueue] = useState([]);

const [matchSuggestions, setMatchSuggestions] = useState({});

  const handleFileUpload = (type, event) => {
    const file = event.target.files[0];
    if (!file) return;

    setFiles(prev => ({ ...prev, [type]: file }));

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        console.log(`${type} parsed:`, results.data.length, 'records');
        setParsedData(prev => ({ ...prev, [type]: results.data }));
      },
      error: (error) => {
        console.error('Error parsing file:', error);
        alert(`Error parsing ${type} file. Please check the format.`);
      }
    });
  };

  const normalizeAmount = (amount) => {
    if (!amount) return 0;
    return parseFloat(String(amount).replace(/,/g, ''));
  };

  const extractUTR = (description) => {
    if (!description) return null;
    const utrMatch = description.match(/UTR\d+|HDFCN\d+|IMPS\d+|CARD\d+/);
    return utrMatch ? utrMatch[0] : null;
  };

  // ==================== FUZZY MATCHING HELPERS ====================

const normalizeDescription = (description) => {
  if (!description) return '';
  
  return description
    .toLowerCase()
    .replace(/[₹$€€£,]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/upi-/gi, 'upi ')
    .replace(/neft-/gi, 'neft ')
    .replace(/imps-/gi, 'imps ')
    .replace(/razorpay/gi, 'rzp')
    .replace(/[-_]/g, ' ')
    .trim();
};

const calculateDescriptionSimilarity = (desc1, desc2) => {
  const normalized1 = normalizeDescription(desc1);
  const normalized2 = normalizeDescription(desc2);
  
  if (!normalized1 || !normalized2) return 0;
  
  const result = Fuzzysort.single(normalized1, normalized2);
  
  if (!result) return 0;
  
  const score = Math.max(0, 100 + result.score / 10);
  return Math.round(score);
};

const findFuzzyRazorpayMatch = (bankTxn, depositAmount, razorpayData, descriptionThreshold = 65) => {
  let bestMatch = null;
  let bestScore = 0;
  
  const bankDesc = bankTxn['Description'] || '';
  const refNo = bankTxn['Ref No./Cheque No.'] || '';
  
  razorpayData.forEach(rp => {
    if (rp['Status'] !== 'captured') return;
    
    const netAmount = normalizeAmount(rp['Net Amount (INR)']);
    const settlementUTR = rp['Settlement UTR'] || '';
    
    // Amount must match (±0.01)
    if (Math.abs(netAmount - depositAmount) >= 0.01) return;
    
    // Check for exact UTR match first
    const hasExactUTR = refNo.includes(settlementUTR) || bankDesc.includes(settlementUTR);
    if (hasExactUTR) {
      bestMatch = rp;
      bestScore = 100; // Exact match via UTR
      return;
    }
    
    // Try fuzzy description matching
    const similarity = calculateDescriptionSimilarity(bankDesc, settlementUTR);
    
    if (similarity >= descriptionThreshold && similarity > bestScore) {
      bestScore = similarity;
      bestMatch = rp;
    }
  });
  
  return bestMatch ? { match: bestMatch, score: bestScore } : null;
};

const findFuzzyDirectUpiMatch = (bankTxn, depositAmount, upiData, descriptionThreshold = 65) => {
  let bestMatch = null;
  let bestScore = 0;
  
  const bankDesc = bankTxn['Description'] || '';
  const refNo = bankTxn['Ref No./Cheque No.'] || '';
  const utr = extractUTR(refNo) || extractUTR(bankDesc);
  
  upiData.forEach(upi => {
    if (upi['Status'] !== 'Success') return;
    
    const upiAmount = normalizeAmount(upi['Amount (INR)']);
    const upiUTR = upi['UTR Number'] || '';
    
    // Amount must match (±0.01)
    if (Math.abs(upiAmount - depositAmount) >= 0.01) return;
    
    // Check for exact UTR match first
    const hasExactUTR = (utr && upiUTR === utr) || refNo.includes(upiUTR);
    if (hasExactUTR) {
      bestMatch = upi;
      bestScore = 100; // Exact match via UTR
      return;
    }
    
    // Try fuzzy description matching
    const upiDesc = `${upi['Payer VPA'] || ''} ${upi['Payee VPA'] || ''} ${upiUTR}`;
    const similarity = calculateDescriptionSimilarity(bankDesc, upiDesc);
    
    if (similarity >= descriptionThreshold && similarity > bestScore) {
      bestScore = similarity;
      bestMatch = upi;
    }
  });
  
  return bestMatch ? { match: bestMatch, score: bestScore } : null;
};


// ==================== SMART SUGGESTIONS HELPER FUNCTIONS ====================

/**
 * Find potential matches for an unmatched transaction
 */
const findMatchSuggestions = (unmatchedTxn, razorpayData, directUpiData, topN = 5) => {
  const suggestions = [];
  
  const bankAmount = unmatchedTxn.amount;
  const bankDesc = unmatchedTxn.description || unmatchedTxn.bankTransaction?.['Description'] || '';
  const bankDate = unmatchedTxn.date || unmatchedTxn.bankTransaction?.['Date'];
  
  console.log(`\n🔍 Finding suggestions for: ${bankDesc}`);
  
  // Check Razorpay transactions
  razorpayData.forEach(rp => {
    if (rp['Status'] !== 'captured') return;
    
    const rpAmount = normalizeAmount(rp['Net Amount (INR)']);
    const rpUTR = rp['Settlement UTR'] || '';
    const rpDate = rp['Settlement Date'] || rp['Created At'];
    
    const amountDiff = Math.abs(rpAmount - bankAmount);
    const amountDiffPercent = (amountDiff / Math.max(rpAmount, bankAmount)) * 100;
    
    let score = 0;
    let reasons = [];
    
    // Score: Amount match (40 points max)
    if (amountDiffPercent === 0) {
      score += 40;
      reasons.push('Exact amount match');
    } else if (amountDiffPercent <= 1) {
      score += 35;
      reasons.push('Amount matches within 1%');
    } else if (amountDiffPercent <= 5) {
      score += 25;
      reasons.push(`Amount close (${amountDiffPercent.toFixed(1)}% diff)`);
    }
    
    // Score: Description similarity (40 points max)
    const descSimilarity = calculateDescriptionSimilarity(bankDesc, rpUTR);
    if (descSimilarity >= 80) {
      score += 40;
      reasons.push('Description highly similar');
    } else if (descSimilarity >= 60) {
      score += 30;
      reasons.push(`Description similar (${descSimilarity}%)`);
    } else if (descSimilarity >= 40) {
      score += 20;
      reasons.push(`Description partially matches (${descSimilarity}%)`);
    }
    
    // Score: Date proximity (20 points max)
    if (bankDate && rpDate) {
      const daysDiff = Math.abs(
        Math.ceil((new Date(bankDate) - new Date(rpDate)) / (1000 * 60 * 60 * 24))
      );
      
      if (daysDiff === 0) {
        score += 20;
        reasons.push('Same date');
      } else if (daysDiff <= 1) {
        score += 15;
        reasons.push('1 day difference');
      } else if (daysDiff <= 3) {
        score += 10;
        reasons.push(`${daysDiff} days difference`);
      } else if (daysDiff <= 7) {
        score += 5;
        reasons.push(`${daysDiff} days difference`);
      }
    }
    
    if (score > 30) {
      suggestions.push({
        source: 'Razorpay',
        transaction: rp,
        score: Math.round(score),
        reasons,
        amountDiff: amountDiffPercent.toFixed(2),
        amount: rpAmount,
        date: rpDate,
        description: `Razorpay Payment ${rp['Payment ID']?.substring(0, 10)}...`,
        rawTransaction: rp
      });
    }
  });
  
  // Check Direct UPI transactions
  directUpiData.forEach(upi => {
    if (upi['Status'] !== 'Success') return;
    
    const upiAmount = normalizeAmount(upi['Amount (INR)']);
    const upiUTR = upi['UTR Number'] || '';
    const upiDate = upi['Transaction Date'] || upi['Created At'];
    const upiVPA = `${upi['Payer VPA'] || ''} ${upi['Payee VPA'] || ''}`;
    
    const amountDiff = Math.abs(upiAmount - bankAmount);
    const amountDiffPercent = (amountDiff / Math.max(upiAmount, bankAmount)) * 100;
    
    let score = 0;
    let reasons = [];
    
    // Amount scoring
    if (amountDiffPercent === 0) {
      score += 40;
      reasons.push('Exact amount match');
    } else if (amountDiffPercent <= 1) {
      score += 35;
      reasons.push('Amount matches within 1%');
    } else if (amountDiffPercent <= 5) {
      score += 25;
      reasons.push(`Amount close (${amountDiffPercent.toFixed(1)}% diff)`);
    }
    
    // Description scoring
    const descSimilarity = calculateDescriptionSimilarity(bankDesc, `${upiUTR} ${upiVPA}`);
    if (descSimilarity >= 80) {
      score += 40;
      reasons.push('Description highly similar');
    } else if (descSimilarity >= 60) {
      score += 30;
      reasons.push(`Description similar (${descSimilarity}%)`);
    } else if (descSimilarity >= 40) {
      score += 20;
      reasons.push(`Description partially matches (${descSimilarity}%)`);
    }
    
    // Date scoring
    if (bankDate && upiDate) {
      const daysDiff = Math.abs(
        Math.ceil((new Date(bankDate) - new Date(upiDate)) / (1000 * 60 * 60 * 24))
      );
      
      if (daysDiff === 0) {
        score += 20;
        reasons.push('Same date');
      } else if (daysDiff <= 1) {
        score += 15;
        reasons.push('1 day difference');
      } else if (daysDiff <= 3) {
        score += 10;
        reasons.push(`${daysDiff} days difference`);
      } else if (daysDiff <= 7) {
        score += 5;
        reasons.push(`${daysDiff} days difference`);
      }
    }
    
    if (score > 30) {
      suggestions.push({
        source: 'Direct UPI',
        transaction: upi,
        score: Math.round(score),
        reasons,
        amountDiff: amountDiffPercent.toFixed(2),
        amount: upiAmount,
        date: upiDate,
        description: `UPI ${upiVPA.substring(0, 20)}...`,
        rawTransaction: upi
      });
    }
  });
  
  const topSuggestions = suggestions
    .sort((a, b) => b.score - a.score)
    .slice(0, topN);
  
  console.log(`✓ Found ${topSuggestions.length} suggestions (scores: ${topSuggestions.map(s => s.score).join(', ')})`);
  
  return topSuggestions;
};

/**
 * Generate suggestions for all unmatched transactions
 */
const generateAllSuggestions = (unreconciledBank, razorpayData, directUpiData) => {
  const suggestionsMap = {};
  
  unreconciledBank.forEach((unmatchedTxn, index) => {
    const suggestions = findMatchSuggestions(unmatchedTxn, razorpayData, directUpiData);
    
    if (suggestions.length > 0) {
      const txnKey = `${unmatchedTxn.date}_${unmatchedTxn.amount}_${index}`;
      suggestionsMap[txnKey] = {
        transaction: unmatchedTxn,
        suggestions: suggestions
      };
    }
  });
  
  return suggestionsMap;
};

const performReconciliation = () => {
  if (!parsedData.bank.length || !parsedData.razorpay.length || !parsedData.directUpi.length) {
    alert('Please upload all three files first!');
    return;
  }

  setLoading(true);
  setTimeout(() => {
    const matched = [];
    const unmatched = [];
    const unreconciledBank = [];
    
    let totalBankCredits = 0;
    let totalMatched = 0;
    let totalRazorpaySettled = 0;
    let totalDirectUpi = 0;
    let fuzzyMatchCount = 0;

    console.log('=== STARTING FUZZY RECONCILIATION ===');

    parsedData.bank.forEach((bankTxn, index) => {
      const depositAmount = normalizeAmount(bankTxn['Deposit Amt']);
      
      if (depositAmount > 0) {
        totalBankCredits += depositAmount;
        const description = bankTxn['Description'] || '';
        const refNo = bankTxn['Ref No./Cheque No.'] || '';
        
        let matchFound = false;
        let matchSource = null;
        let matchDetails = null;
        let matchScore = 0;
        let matchType = 'exact'; // 'exact' or 'fuzzy'

        console.log(`\n[${index + 1}] Processing: ${description}`);

        // Check manual matches first
        const manualMatch = manualMatches.find(m => 
          m.bankTransaction['Date'] === bankTxn['Date'] && 
          m.bankTransaction['Ref No./Cheque No.'] === refNo
        );

        if (manualMatch) {
          console.log('  ✓ Manual match found');
          matchFound = true;
          matchSource = manualMatch.source;
          matchDetails = manualMatch.sourceTransaction;
          matchScore = 100;
          matchType = 'manual';
          
          if (matchSource === 'Razorpay') {
            totalRazorpaySettled += depositAmount;
          } else {
            totalDirectUpi += depositAmount;
          }
        } 
        // Try Razorpay matching (exact + fuzzy)
        else if (description.includes('RAZORPAY') || description.includes('NEFT-RAZORPAY')) {
          console.log('  → Trying Razorpay match...');
          
          // ✅ IMPROVED: Try exact match with better tolerance
          const exactRazorpayMatch = parsedData.razorpay.find(rp => {
            const netAmount = normalizeAmount(rp['Net Amount (INR)']);
            const settlementUTR = rp['Settlement UTR'];
            
            // ✅ NEW: Allow ±₹2 tolerance for rounding issues
            const amountDiff = Math.abs(netAmount - depositAmount);
            const amountMatch = amountDiff <= 2.0;
            
            const utrMatch = settlementUTR && (
              refNo.includes(settlementUTR) || 
              description.includes(settlementUTR)
            );
            
            return (
              rp['Status'] === 'captured' &&
              amountMatch &&
              utrMatch
            );
          });

          if (exactRazorpayMatch) {
            console.log('  ✓ Exact Razorpay match found (with tolerance)');
            matchFound = true;
            matchSource = 'Razorpay';
            matchDetails = exactRazorpayMatch;
            matchScore = 100;
            totalRazorpaySettled += depositAmount;
          } else {
            // ✅ NEW: Try amount-only match if UTR match failed
            const amountOnlyMatch = parsedData.razorpay.find(rp => {
              const netAmount = normalizeAmount(rp['Net Amount (INR)']);
              const amountDiff = Math.abs(netAmount - depositAmount);
              const percentDiff = (amountDiff / depositAmount) * 100;
              
              return (
                rp['Status'] === 'captured' &&
                percentDiff <= 3.0 && // Within 3%
                amountDiff <= 50 // And within ₹50
              );
            });
            
            if (amountOnlyMatch) {
              console.log('  ⚠️ Amount-based Razorpay match found (no UTR)');
              matchFound = true;
              matchSource = 'Razorpay';
              matchDetails = amountOnlyMatch;
              matchScore = 85;
              matchType = 'fuzzy';
              fuzzyMatchCount++;
              totalRazorpaySettled += depositAmount;
            } else {
              // Try existing fuzzy match
              const fuzzyResult = findFuzzyRazorpayMatch(bankTxn, depositAmount, parsedData.razorpay);
              
              if (fuzzyResult) {
                console.log(`  ⚠️ Fuzzy Razorpay match found (${fuzzyResult.score}% confidence)`);
                matchFound = true;
                matchSource = 'Razorpay';
                matchDetails = fuzzyResult.match;
                matchScore = fuzzyResult.score;
                matchType = 'fuzzy';
                fuzzyMatchCount++;
                totalRazorpaySettled += depositAmount;
              } else {
                console.log('  ✗ No Razorpay match');
              }
            }
          }
        }

        // Try Direct UPI matching (exact + fuzzy) if no Razorpay match
        if (!matchFound && description.includes('UPI')) {
          console.log('  → Trying Direct UPI match...');
          const utr = extractUTR(refNo) || extractUTR(description);
          
          if (utr) {
            // ✅ IMPROVED: Try exact match with better tolerance
            const exactUpiMatch = parsedData.directUpi.find(upi => {
              const upiAmount = normalizeAmount(upi['Amount (INR)']);
              const upiUTR = upi['UTR Number'];
              
              // ✅ NEW: Allow ±₹2 tolerance
              const amountDiff = Math.abs(upiAmount - depositAmount);
              const amountMatch = amountDiff <= 2.0;
              
              const utrMatch = (upiUTR === utr || refNo.includes(upiUTR));
              
              return (
                upi['Status'] === 'Success' &&
                amountMatch &&
                utrMatch
              );
            });

            if (exactUpiMatch) {
              console.log('  ✓ Exact UPI match found (with tolerance)');
              matchFound = true;
              matchSource = 'Direct UPI';
              matchDetails = exactUpiMatch;
              matchScore = 100;
              totalDirectUpi += depositAmount;
            }
          }
          
          // ✅ NEW: Try amount-only match if UTR match failed
          if (!matchFound) {
            const amountOnlyUpiMatch = parsedData.directUpi.find(upi => {
              const upiAmount = normalizeAmount(upi['Amount (INR)']);
              const amountDiff = Math.abs(upiAmount - depositAmount);
              const percentDiff = (amountDiff / depositAmount) * 100;
              
              return (
                upi['Status'] === 'Success' &&
                percentDiff <= 3.0 && // Within 3%
                amountDiff <= 50 // And within ₹50
              );
            });
            
            if (amountOnlyUpiMatch) {
              console.log('  ⚠️ Amount-based UPI match found (no UTR)');
              matchFound = true;
              matchSource = 'Direct UPI';
              matchDetails = amountOnlyUpiMatch;
              matchScore = 85;
              matchType = 'fuzzy';
              fuzzyMatchCount++;
              totalDirectUpi += depositAmount;
            } else {
              // Try existing fuzzy match
              const fuzzyResult = findFuzzyDirectUpiMatch(bankTxn, depositAmount, parsedData.directUpi);
              
              if (fuzzyResult) {
                console.log(`  ⚠️ Fuzzy UPI match found (${fuzzyResult.score}% confidence)`);
                matchFound = true;
                matchSource = 'Direct UPI';
                matchDetails = fuzzyResult.match;
                matchScore = fuzzyResult.score;
                matchType = 'fuzzy';
                fuzzyMatchCount++;
                totalDirectUpi += depositAmount;
              } else {
                console.log('  ✗ No UPI match');
              }
            }
          }
        }

        if (matchFound) {
          matched.push({
            bankTransaction: bankTxn,
            source: matchSource,
            sourceTransaction: matchDetails,
            amount: depositAmount,
            date: bankTxn['Date'],
            refNo: refNo,
            isManual: matchType === 'manual',
            matchScore: matchScore,
            matchType: matchType // 'exact', 'fuzzy', or 'manual'
          });
          totalMatched += depositAmount;
        } else {
          console.log('  ✗ No match found - adding to unreconciled');
          unreconciledBank.push({
            bankTransaction: bankTxn,
            amount: depositAmount,
            date: bankTxn['Date'],
            description: description,
            reason: description.includes('ATM') ? 'ATM Withdrawal (Debit)' : 'Source Unknown'
          });
        }
      }
    });

    // Check for unmatched Razorpay transactions
    parsedData.razorpay.forEach(rpTxn => {
      if (rpTxn['Status'] === 'captured') {
        const netAmount = normalizeAmount(rpTxn['Net Amount (INR)']);
        
        const foundInBank = matched.some(m => 
          m.source === 'Razorpay' && 
          m.sourceTransaction['Payment ID'] === rpTxn['Payment ID']
        );

        if (!foundInBank) {
          unmatched.push({
            source: 'Razorpay',
            transaction: rpTxn,
            amount: netAmount,
            reason: rpTxn['Settlement UTR'] === 'PENDING' ? 'Settlement Pending' : 'Not found in bank statement'
          });
        }
      } else if (rpTxn['Status'] === 'failed') {
        unmatched.push({
          source: 'Razorpay',
          transaction: rpTxn,
          amount: normalizeAmount(rpTxn['Amount (INR)']),
          reason: 'Payment Failed'
        });
      }
    });

    // Check for unmatched Direct UPI transactions
    parsedData.directUpi.forEach(upiTxn => {
      if (upiTxn['Status'] === 'Success') {
        const upiAmount = normalizeAmount(upiTxn['Amount (INR)']);
        
        const foundInBank = matched.some(m => 
          m.source === 'Direct UPI' && 
          m.sourceTransaction['Transaction ID'] === upiTxn['Transaction ID']
        );

        if (!foundInBank) {
          unmatched.push({
            source: 'Direct UPI',
            transaction: upiTxn,
            amount: upiAmount,
            reason: 'Not found in bank statement'
          });
        }
      } else if (upiTxn['Status'] === 'Failed') {
        unmatched.push({
          source: 'Direct UPI',
          transaction: upiTxn,
          amount: normalizeAmount(upiTxn['Amount (INR)']),
          reason: 'Payment Failed'
        });
      }
    });

    console.log('\n=== RECONCILIATION COMPLETE ===');
    console.log(`Total Matched: ${matched.length}`);
    console.log(`Exact Matches: ${matched.filter(m => m.matchType === 'exact').length}`);
    console.log(`Fuzzy Matches: ${fuzzyMatchCount}`);
    console.log(`Manual Matches: ${matched.filter(m => m.matchType === 'manual').length}`);

    // ✨ NEW: Generate smart suggestions for unmatched transactions
    console.log('\n=== GENERATING SMART SUGGESTIONS ===');
    const suggestions = generateAllSuggestions(
      unreconciledBank,
      parsedData.razorpay,
      parsedData.directUpi
    );
    setMatchSuggestions(suggestions);
    console.log(`Generated suggestions for ${Object.keys(suggestions).length} unreconciled transactions`);

    const results = {
      matched,
      unmatched,
      unreconciledBank,
      summary: {
        totalBankCredits: totalBankCredits.toFixed(2),
        totalMatched: totalMatched.toFixed(2),
        totalRazorpaySettled: totalRazorpaySettled.toFixed(2),
        totalDirectUpi: totalDirectUpi.toFixed(2),
        matchedCount: matched.length,
        unmatchedCount: unmatched.length,
        unreconciledBankCount: unreconciledBank.length,
        matchPercentage: ((totalMatched / totalBankCredits) * 100).toFixed(1),
        manualMatchCount: manualMatches.length,
        exactMatchCount: matched.filter(m => m.matchType === 'exact').length,
        fuzzyMatchCount: fuzzyMatchCount
      }
    };

    // Store data for analyzer
    localStorage.setItem('parsedBankData', JSON.stringify(parsedData.bank));
    localStorage.setItem('parsedRazorpayData', JSON.stringify(parsedData.razorpay));
    localStorage.setItem('parsedUpiData', JSON.stringify(parsedData.directUpi));
    localStorage.setItem('reconciliationResults', JSON.stringify(results));

    setReconciliationResults(results);
    setActiveTab('results');
    setLoading(false);
    
    // Show enhanced alert with suggestions info
    const suggestionCount = Object.keys(suggestions).length;
    
    if (fuzzyMatchCount > 0 || suggestionCount > 0) {
      alert(
        `✅ Reconciliation Complete!\n\n` +
        `📊 Total Matches: ${matched.length}\n` +
        `✓ Exact Matches: ${matched.filter(m => m.matchType === 'exact').length}\n` +
        `⚠️ Fuzzy Matches: ${fuzzyMatchCount} (review recommended)\n` +
        `👤 Manual Matches: ${matched.filter(m => m.matchType === 'manual').length}\n\n` +
        `❌ Unmatched Bank: ${unreconciledBank.length}\n` +
        `❌ Unmatched Payments: ${unmatched.length}\n\n` +
        (suggestionCount > 0 ? `💡 Smart Suggestions: ${suggestionCount} transactions have suggested matches!\n\n` : '') +
        `💰 Match Rate: ${((totalMatched / totalBankCredits) * 100).toFixed(1)}%`
      );
    } else {
      alert(
        `✅ Reconciliation Complete!\n\n` +
        `📊 Total Matches: ${matched.length}\n` +
        `✓ Exact Matches: ${matched.filter(m => m.matchType === 'exact').length}\n` +
        `👤 Manual Matches: ${matched.filter(m => m.matchType === 'manual').length}\n\n` +
        `❌ Unmatched Bank: ${unreconciledBank.length}\n` +
        `❌ Unmatched Payments: ${unmatched.length}\n\n` +
        `💰 Match Rate: ${((totalMatched / totalBankCredits) * 100).toFixed(1)}%`
      );
    }
  }, 500);
};


const runAIMatching = async () => {
  setAiProcessing(true);
  
  try {
    // Get unmatched transactions
    const unmatchedBank = reconciliationResults.unreconciledBank;
    
    // Call AI
    const matches = await geminiService.findMatches(
      unmatchedBank,
      parsedData.razorpay,
      parsedData.directUpi
    );
    
    setAiMatches(matches);
    
    if (matches.length > 0) {
      alert(`🎉 AI found ${matches.length} potential matches!\n\nScroll down to review them.`);
    } else {
      alert('🤔 AI couldn\'t find any confident matches.\n\nThese transactions may require manual review.');
    }
    
  } catch (error) {
    console.error('AI Matching Error:', error);
    alert('❌ AI matching failed. Check console for details.');
  }
  
  setAiProcessing(false);
};

const acceptAIMatch = (match, idx) => {
  console.log('Accepting AI match:', match);
  
  // 1. Get the bank transaction
  const bankIndex = parseInt(match.bankId);
  const bankTxn = reconciliationResults.unreconciledBank[bankIndex];
  
  if (!bankTxn) {
    alert('Error: Bank transaction not found');
    return;
  }
  
  // 2. Find the matched payment transaction - SMART DETECTION
  let matchedTransaction = null;
  let matchSource = null;
  let searchIndex = -1;
  
  // Extract the index from matchedId (could be "razorpay_X" or "upi_X")
  if (match.matchedId.startsWith('razorpay_')) {
    searchIndex = parseInt(match.matchedId.replace('razorpay_', ''));
    matchedTransaction = parsedData.razorpay[searchIndex];
    matchSource = 'Razorpay';
    console.log('Searching Razorpay at index:', searchIndex);
    
  } else if (match.matchedId.startsWith('upi_')) {
    searchIndex = parseInt(match.matchedId.replace('upi_', ''));
    matchedTransaction = parsedData.directUpi[searchIndex];
    matchSource = 'Direct UPI';
    console.log('Searching UPI at index:', searchIndex);
  }
  
  // 3. If not found by index, try smart search by amount
  if (!matchedTransaction) {
    console.warn('Transaction not found by index, trying amount search...');
    
    const targetAmount = bankTxn.amount;
    
    // Try Razorpay first (most common for settlements)
    matchedTransaction = parsedData.razorpay.find(rzp => {
      const netAmount = parseFloat((rzp['Net Amount (INR)'] || '0').replace(/,/g, ''));
      const amountDiff = Math.abs(netAmount - targetAmount);
      const percentDiff = (amountDiff / targetAmount) * 100;
      return rzp['Status'] === 'captured' && percentDiff <= 3;
    });
    
    if (matchedTransaction) {
      matchSource = 'Razorpay';
      console.log('Found via Razorpay amount search');
    } else {
      // Try UPI
      matchedTransaction = parsedData.directUpi.find(upi => {
        const upiAmount = parseFloat((upi['Amount (INR)'] || '0').replace(/,/g, ''));
        const amountDiff = Math.abs(upiAmount - targetAmount);
        const percentDiff = (amountDiff / targetAmount) * 100;
        return upi['Status'] === 'Success' && percentDiff <= 3;
      });
      
      if (matchedTransaction) {
        matchSource = 'Direct UPI';
        console.log('Found via UPI amount search');
      }
    }
  }
  
  if (!matchedTransaction) {
    alert(
      `⚠️ Could not find the matching transaction.\n\n` +
      `Match ID: ${match.matchedId}\n` +
      `Match Type: ${match.matchType}\n` +
      `Bank Amount: ₹${bankTxn.amount}\n\n` +
      `This might happen if:\n` +
      `• The transaction was already matched\n` +
      `• The index doesn't match the data\n` +
      `• The transaction was filtered out\n\n` +
      `Try clicking "Reject" and running AI matching again.`
    );
    
    console.error('Match details:', match);
    console.error('Available Razorpay:', parsedData.razorpay.length);
    console.error('Available UPI:', parsedData.directUpi.length);
    return;
  }
  
  console.log('Found matching transaction:', matchedTransaction);
  
  // 4. Create the new matched record
  const newMatch = {
    bankTransaction: bankTxn.bankTransaction,
    source: matchSource,
    sourceTransaction: matchedTransaction,
    amount: bankTxn.amount,
    date: bankTxn.date,
    refNo: bankTxn.bankTransaction['Ref No./Cheque No.'] || '',
    isManual: false,
    matchScore: match.confidence,
    matchType: 'ai',
    aiReasoning: match.reasoning
  };
  
  // 5. Calculate updated stats
  const newTotalMatched = parseFloat(reconciliationResults.summary.totalMatched) + bankTxn.amount;
  const newMatchedCount = reconciliationResults.matched.length + 1;
  const totalTransactions = newMatchedCount + reconciliationResults.unreconciledBank.length - 1;
  const newMatchPercentage = ((newMatchedCount / totalTransactions) * 100).toFixed(1);
  
  // 6. Update reconciliation results
  const updatedResults = {
    ...reconciliationResults,
    matched: [...reconciliationResults.matched, newMatch],
    unreconciledBank: reconciliationResults.unreconciledBank.filter((_, i) => i !== bankIndex),
    summary: {
      ...reconciliationResults.summary,
      matchedCount: newMatchedCount,
      unreconciledBankCount: reconciliationResults.unreconciledBank.length - 1,
      totalMatched: newTotalMatched.toFixed(2),
      matchPercentage: newMatchPercentage,
      totalRazorpaySettled: matchSource === 'Razorpay' 
        ? (parseFloat(reconciliationResults.summary.totalRazorpaySettled) + bankTxn.amount).toFixed(2)
        : reconciliationResults.summary.totalRazorpaySettled,
      totalDirectUpi: matchSource === 'Direct UPI'
        ? (parseFloat(reconciliationResults.summary.totalDirectUpi) + bankTxn.amount).toFixed(2)
        : reconciliationResults.summary.totalDirectUpi
    }
  };
  
  // 7. Update state and storage
  setReconciliationResults(updatedResults);
  setAiMatches(prev => prev.filter((_, i) => i !== idx));
  localStorage.setItem('reconciliationResults', JSON.stringify(updatedResults));
  
  // 8. Success message
  alert(
    `✅ Match Accepted Successfully!\n\n` +
    `Bank: ₹${bankTxn.amount}\n` +
    `Matched with: ${matchSource}\n` +
    `Confidence: ${match.confidence}%\n\n` +
    `📊 Updated Stats:\n` +
    `Match Rate: ${newMatchPercentage}%\n` +
    `Matched: ${newMatchedCount}\n` +
    `Unreconciled: ${reconciliationResults.unreconciledBank.length - 1}`
  );
  
  console.log('✅ Match accepted successfully:', newMatch);
};
/**
 * Accept a suggestion and create a manual match
 */
const acceptSuggestion = (bankTxn, suggestion) => {
  const confirmed = window.confirm(
    `Match this transaction?\n\n` +
    `Bank: ₹${bankTxn.amount.toFixed(2)} on ${bankTxn.date}\n` +
    `${suggestion.source}: ₹${suggestion.amount.toFixed(2)}\n\n` +
    `Match Confidence: ${suggestion.score}%\n` +
    `Reasons: ${suggestion.reasons.join(', ')}`
  );
  
  if (!confirmed) return;
  
  const newMatch = {
    bankTransaction: bankTxn.bankTransaction,
    source: suggestion.source,
    sourceTransaction: suggestion.rawTransaction,
    amount: bankTxn.amount,
    date: bankTxn.date,
    refNo: bankTxn.bankTransaction['Ref No./Cheque No.'],
    isManual: true,
    matchScore: suggestion.score,
    matchType: 'suggested',
    matchedAt: new Date().toISOString()
  };
  
  setManualMatches(prev => [...prev, newMatch]);
  
  alert(
    `✅ Match accepted!\n\n` +
    `This transaction will appear as matched when you re-run reconciliation.\n\n` +
    `Click "Start Reconciliation" to see updated results.`
  );
};

/**
 * Reject/remove a suggestion
 */
const rejectSuggestion = (txnKey, suggestionIndex) => {
  setMatchSuggestions(prev => {
    const updated = { ...prev };
    if (updated[txnKey]) {
      updated[txnKey].suggestions = updated[txnKey].suggestions.filter(
        (_, idx) => idx !== suggestionIndex
      );
      
      if (updated[txnKey].suggestions.length === 0) {
        delete updated[txnKey];
      }
    }
    return updated;
  });
  
  console.log('Suggestion rejected');
};

  const selectBankTransaction = (txn) => {
    setSelectedBankTxn(txn);
  };

  const selectPaymentTransaction = (txn, source) => {
    setSelectedPaymentTxn({ transaction: txn, source });
  };

  const createManualMatch = () => {
    if (!selectedBankTxn || !selectedPaymentTxn) {
      alert('Please select both a bank transaction and a payment transaction to match');
      return;
    }

    const bankAmount = normalizeAmount(selectedBankTxn.amount);
    const paymentAmount = normalizeAmount(
      selectedPaymentTxn.source === 'Razorpay' 
        ? selectedPaymentTxn.transaction.transaction['Net Amount (INR)']
        : selectedPaymentTxn.transaction.transaction['Amount (INR)']
    );

    if (Math.abs(bankAmount - paymentAmount) > 1) {
      const confirmed = window.confirm(
        `Warning: Amount mismatch!\nBank: ₹${bankAmount.toFixed(2)}\nPayment: ₹${paymentAmount.toFixed(2)}\n\nDo you still want to match these transactions?`
      );
      if (!confirmed) return;
    }

    const newMatch = {
      bankTransaction: selectedBankTxn.bankTransaction,
      source: selectedPaymentTxn.source,
      sourceTransaction: selectedPaymentTxn.transaction.transaction,
      amount: bankAmount,
      date: selectedBankTxn.date,
      refNo: selectedBankTxn.bankTransaction['Ref No./Cheque No.'],
      isManual: true,
      matchedAt: new Date().toISOString()
    };

    setManualMatches(prev => [...prev, newMatch]);
    setSelectedBankTxn(null);
    setSelectedPaymentTxn(null);
    alert('Manual match created! Click "Start Reconciliation" to see updated results.');
  };

  const removeManualMatch = (index) => {
    const confirmed = window.confirm('Are you sure you want to remove this manual match?');
    if (confirmed) {
      setManualMatches(prev => prev.filter((_, i) => i !== index));
      alert('Manual match removed! Click "Start Reconciliation" to see updated results.');
    }
  };

  // Export Functions
  const exportToCSV = (data, filename) => {
    const csv = Papa.unparse(data);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const exportMatchedTransactions = () => {
    if (!reconciliationResults) return;

    const exportData = reconciliationResults.matched.map(match => ({
      'Date': match.date,
      'Amount': match.amount.toFixed(2),
      'Source': match.source,
      'Bank Description': match.bankTransaction['Description'],
      'Bank Reference': match.refNo,
      'Payment ID': match.sourceTransaction['Payment ID'] || match.sourceTransaction['Transaction ID'],
      'Order ID': match.sourceTransaction['Order ID'] || '',
      'Match Type': match.isManual ? 'Manual' : 'Auto',
      'Status': 'Matched'
    }));

    exportToCSV(exportData, `matched_transactions_${new Date().toISOString().split('T')[0]}.csv`);
  };

  const exportUnmatchedTransactions = () => {
    if (!reconciliationResults) return;

    const exportData = reconciliationResults.unmatched.map(unm => ({
      'Source': unm.source,
      'Transaction ID': unm.transaction['Payment ID'] || unm.transaction['Transaction ID'] || unm.transaction['Order ID'],
      'Amount': unm.amount.toFixed(2),
      'Status': unm.transaction['Status'],
      'Reason': unm.reason,
      'Date': unm.transaction['Created At'] || unm.transaction['Transaction Date'] || ''
    }));

    exportToCSV(exportData, `unmatched_transactions_${new Date().toISOString().split('T')[0]}.csv`);
  };

  const exportUnreconciledBank = () => {
    if (!reconciliationResults) return;

    const exportData = reconciliationResults.unreconciledBank.map(unr => ({
      'Date': unr.date,
      'Amount': unr.amount.toFixed(2),
      'Description': unr.description,
      'Reference': unr.bankTransaction['Ref No./Cheque No.'],
      'Reason': unr.reason,
      'Status': 'Unreconciled'
    }));

    exportToCSV(exportData, `unreconciled_bank_${new Date().toISOString().split('T')[0]}.csv`);
  };

  const exportFullReport = () => {
    if (!reconciliationResults) return;

    const reportData = [
      ['RECONCILIATION SUMMARY REPORT'],
      ['Generated On', new Date().toLocaleString()],
      [''],
      ['SUMMARY'],
      ['Total Bank Credits', `₹${reconciliationResults.summary.totalBankCredits}`],
      ['Total Matched', `₹${reconciliationResults.summary.totalMatched}`],
      ['Match Percentage', `${reconciliationResults.summary.matchPercentage}%`],
      ['Razorpay Settled', `₹${reconciliationResults.summary.totalRazorpaySettled}`],
      ['Direct UPI', `₹${reconciliationResults.summary.totalDirectUpi}`],
      ['Matched Transactions', reconciliationResults.summary.matchedCount],
      ['Unmatched Transactions', reconciliationResults.summary.unmatchedCount],
      ['Unreconciled Bank Entries', reconciliationResults.summary.unreconciledBankCount],
      ['Manual Matches', reconciliationResults.summary.manualMatchCount],
      [''],
      ['MATCHED TRANSACTIONS'],
      ['Date', 'Amount', 'Source', 'Bank Description', 'Reference', 'Match Type'],
      ...reconciliationResults.matched.map(m => [
        m.date,
        m.amount.toFixed(2),
        m.source,
        m.bankTransaction['Description'],
        m.refNo,
        m.isManual ? 'Manual' : 'Auto'
      ]),
      [''],
      ['UNMATCHED TRANSACTIONS'],
      ['Source', 'Transaction ID', 'Amount', 'Reason'],
      ...reconciliationResults.unmatched.map(u => [
        u.source,
        u.transaction['Payment ID'] || u.transaction['Transaction ID'],
        u.amount.toFixed(2),
        u.reason
      ]),
      [''],
      ['UNRECONCILED BANK TRANSACTIONS'],
      ['Date', 'Amount', 'Description', 'Reference', 'Reason'],
      ...reconciliationResults.unreconciledBank.map(u => [
        u.date,
        u.amount.toFixed(2),
        u.description,
        u.bankTransaction['Ref No./Cheque No.'],
        u.reason
      ])
    ];

    exportToCSV(reportData, `full_reconciliation_report_${new Date().toISOString().split('T')[0]}.csv`);
  };

  // OCR Functions
  const handleOcrFileUpload = (event) => {
    const file = event.target.files[0];
    if (!file) return;

    const validTypes = ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg'];
    if (!validTypes.includes(file.type)) {
      alert('Please upload a PDF or image file (PNG, JPG)');
      return;
    }

    setOcrFile(file);
    setExtractedText('');
    setParsedTransactions([]);
  };


  const convertPdfToImages = async (pdfFile) => {
  try {
    console.log('=== CONVERTING PDF TO IMAGES ===');
    
    // Read the PDF file
    const arrayBuffer = await pdfFile.arrayBuffer();
    
    // Load the PDF
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    const totalPages = pdf.numPages;
    
    console.log(`PDF has ${totalPages} pages`);
    
    const images = [];
    
    // Process each page
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      console.log(`Processing page ${pageNum}/${totalPages}...`);
      
      // Get the page
      const page = await pdf.getPage(pageNum);
      
      // Set scale (higher = better quality, but slower)
      const scale = 2.0;
      const viewport = page.getViewport({ scale });
      
      // Create a canvas to render the page
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      canvas.height = viewport.height;
      canvas.width = viewport.width;
      
      // Render the page onto the canvas
      await page.render({
        canvasContext: context,
        viewport: viewport
      }).promise;
      
      // Convert canvas to image data URL
      const imageDataUrl = canvas.toDataURL('image/png');
      
      images.push({
        pageNumber: pageNum,
        imageData: imageDataUrl
      });
      
      // Update progress
      const progress = Math.round((pageNum / totalPages) * 30); // First 30% for conversion
      setOcrProgress(progress);
    }
    
    console.log(`✓ Converted ${images.length} pages to images`);
    return images;
    
  } catch (error) {
    console.error('PDF conversion error:', error);
    throw new Error('Failed to convert PDF to images: ' + error.message);
  }
};

  const processOCR = async () => {
    if (!ocrFile) {
      alert('Please upload a file first!');
      return;
    }

    setOcrProcessing(true);
    setOcrProgress(0);
    setExtractedText('');

    try {
      let imageFile = ocrFile;

      if (ocrFile.type === 'application/pdf') {
  console.log('=== PDF FILE DETECTED ===');
  
  try {
    // Step 1: Convert PDF pages to images
    const pdfImages = await convertPdfToImages(ocrFile);
    
    alert(`PDF converted! Found ${pdfImages.length} page(s). Starting OCR...`);
    
    // Step 2: Process each page with OCR
    let allTransactions = [];
    let allText = '';
    let totalConfidence = 0;
    
    for (let i = 0; i < pdfImages.length; i++) {
      const { pageNumber, imageData } = pdfImages[i];
      
      console.log(`\n=== PROCESSING PAGE ${pageNumber}/${pdfImages.length} ===`);
      
      // Convert data URL to blob for Tesseract
      const response = await fetch(imageData);
      const blob = await response.blob();
      
      // Run Tesseract on this page
      const result = await Tesseract.recognize(
        blob,
        'eng',
        {
          logger: (m) => {
            if (m.status === 'recognizing text') {
              const baseProgress = 30 + (i * 60 / pdfImages.length);
              const pageProgress = (m.progress * 60) / pdfImages.length;
              setOcrProgress(Math.round(baseProgress + pageProgress));
            }
          }
        }
      );
      
      const pageText = result.data.text;
      const pageConfidence = result.data.confidence;
      
      console.log(`Page ${pageNumber} confidence: ${pageConfidence}%`);
      
      allText += `\n\n--- PAGE ${pageNumber} ---\n\n${pageText}`;
      totalConfidence += pageConfidence;
      
      // Parse transactions from this page
      const pageTransactions = parseTransactionsFromText(pageText);
      console.log(`Found ${pageTransactions.length} transactions on page ${pageNumber}`);
      
      allTransactions = [...allTransactions, ...pageTransactions];
    }
    
    const avgConfidence = totalConfidence / pdfImages.length;
    
    console.log(`\n=== PDF OCR COMPLETE ===`);
    console.log(`Total pages: ${pdfImages.length}`);
    console.log(`Total transactions: ${allTransactions.length}`);
    console.log(`Average confidence: ${avgConfidence.toFixed(1)}%`);
    
    setExtractedText(allText);
    
    // Step 3: Check confidence threshold
    const CONFIDENCE_THRESHOLD = 70;
    
    if (avgConfidence < CONFIDENCE_THRESHOLD) {
      console.log(`⚠️ Low confidence (${avgConfidence.toFixed(1)}%). Trying Azure DI...`);
      
      const shouldTryAzure = window.confirm(
        `OCR confidence is low (${avgConfidence.toFixed(1)}%).\n\n` +
        `Would you like to try Azure Document Intelligence for better accuracy?\n` +
        `(This will use paid API credits)\n\n` +
        `Note: Azure will process the first page only.`
      );
      
      if (shouldTryAzure) {
        // Convert first page to blob for Azure
        const firstPageResponse = await fetch(pdfImages[0].imageData);
        const firstPageBlob = await firstPageResponse.blob();
        const firstPageFile = new File([firstPageBlob], 'page1.png', { type: 'image/png' });
        
        await tryAzureDocumentIntelligence(firstPageFile, allText);
        return;
      }
    }
    
    // Step 4: Handle results
    if (allTransactions.length === 0) {
      console.log('⚠️ No transactions found in PDF');
      
      const choice = window.confirm(
        `No transactions detected from PDF OCR.\n\n` +
        `Options:\n` +
        `OK = Try Azure DI on first page (paid)\n` +
        `Cancel = Manual entry\n\n` +
        `What would you like to do?`
      );
      
      if (choice) {
        const firstPageResponse = await fetch(pdfImages[0].imageData);
        const firstPageBlob = await firstPageResponse.blob();
        const firstPageFile = new File([firstPageBlob], 'page1.png', { type: 'image/png' });
        
        await tryAzureDocumentIntelligence(firstPageFile, allText);
        return;
      } else {
        addToManualReviewQueue(ocrFile, allText, 'No transactions detected in PDF');
        setOcrProcessing(false);
        return;
      }
    }
    
    setParsedTransactions(allTransactions);
    setShowOcrPreview(true);
    setOcrProcessing(false);
    
    alert(
      `PDF OCR Complete!\n\n` +
      `Pages processed: ${pdfImages.length}\n` +
      `Transactions found: ${allTransactions.length}\n` +
      `Average confidence: ${avgConfidence.toFixed(1)}%`
    );
    
    return; // Exit here since we've processed the PDF
    
  } catch (error) {
    console.error('PDF processing error:', error);
    alert('PDF processing failed: ' + error.message + '\n\nAdding to manual review queue...');
    addToManualReviewQueue(ocrFile, '', 'PDF Error: ' + error.message);
    setOcrProcessing(false);
    return;
  }
}

      // Step 1: Try Tesseract first
      console.log('=== STARTING TESSERACT OCR ===');
      
      const result = await Tesseract.recognize(
        imageFile,
        'eng',
        {
          logger: (m) => {
            if (m.status === 'recognizing text') {
              setOcrProgress(Math.round(m.progress * 100));
            }
          }
        }
      );

      const text = result.data.text;
      const confidence = result.data.confidence; // Tesseract confidence (0-100)
      
      console.log(`Tesseract Confidence: ${confidence}%`);
      
      setExtractedText(text);
      
      // Step 2: Check confidence threshold
      const CONFIDENCE_THRESHOLD = 70;
      
      if (confidence < CONFIDENCE_THRESHOLD) {
        console.log(`⚠️ Low confidence (${confidence}%). Trying Azure DI...`);
        
        const shouldTryAzure = window.confirm(
          `Tesseract confidence is low (${confidence.toFixed(1)}%).\n\n` +
          `Would you like to try Azure Document Intelligence for better accuracy?\n` +
          `(This will use paid API credits)`
        );
        
        if (shouldTryAzure) {
          await tryAzureDocumentIntelligence(imageFile, text);
          return;
        }
      }
      
      // Step 3: Parse transactions
      const transactions = parseTransactionsFromText(text);
      
      if (transactions.length === 0) {
        console.log('⚠️ No transactions found. Suggesting alternatives...');
        
        const choice = window.confirm(
          `No transactions detected from OCR.\n\n` +
          `Options:\n` +
          `OK = Try Azure DI (paid)\n` +
          `Cancel = Manual entry\n\n` +
          `What would you like to do?`
        );
        
        if (choice) {
          await tryAzureDocumentIntelligence(imageFile, text);
          return;
        } else {
          addToManualReviewQueue(imageFile, text, 'No transactions detected');
          return;
        }
      }
      
      setParsedTransactions(transactions);
      setShowOcrPreview(true);
      setOcrProcessing(false);
      
      alert(`OCR Complete! Found ${transactions.length} transactions (Confidence: ${confidence.toFixed(1)}%)`);

    } catch (error) {
      console.error('OCR Error:', error);
      alert('OCR processing failed. Adding to manual review queue...');
      addToManualReviewQueue(ocrFile, '', 'OCR Error: ' + error.message);
      setOcrProcessing(false);
    }
  };

  // Azure Document Intelligence Integration
  const tryAzureDocumentIntelligence = async (imageFile, fallbackText) => {
    try {
      console.log('=== STARTING AZURE DOCUMENT INTELLIGENCE ===');
      setOcrProgress(0);
      
      const azureEndpoint = localStorage.getItem('azure_di_endpoint');
      const azureKey = localStorage.getItem('azure_di_key');
      
      if (!azureEndpoint || !azureKey) {
        alert('Azure DI not configured!\n\nPlease add your credentials:\n1. Open browser console (F12)\n2. Run:\nlocalStorage.setItem("azure_di_endpoint", "YOUR_ENDPOINT");\nlocalStorage.setItem("azure_di_key", "YOUR_KEY");');
        addToManualReviewQueue(imageFile, fallbackText, 'Azure credentials missing');
        setOcrProcessing(false);
        return;
      }
      
      const base64Image = await fileToBase64(imageFile);
      
      setOcrProgress(30);
      
      const response = await fetch(`${azureEndpoint}/formrecognizer/documentModels/prebuilt-layout:analyze?api-version=2023-07-31`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Ocp-Apim-Subscription-Key': azureKey
        },
        body: JSON.stringify({
          base64Source: base64Image.split(',')[1]
        })
      });
      
      if (!response.ok) {
        throw new Error('Azure DI API call failed');
      }
      
      const operationLocation = response.headers.get('Operation-Location');
      
      setOcrProgress(50);
      const azureResults = await pollAzureResults(operationLocation, azureKey);
      
      setOcrProgress(80);
      
      const extractedText = extractTextFromAzure(azureResults);
      const confidence = azureResults.confidence || 0;
      
      console.log(`Azure DI Confidence: ${(confidence * 100).toFixed(1)}%`);
      
      setExtractedText(extractedText);
      
      if (confidence < 0.85) {
        console.log(`⚠️ Azure confidence still low (${(confidence * 100).toFixed(1)}%)`);
        
        const shouldManualReview = window.confirm(
          `Azure DI confidence is ${(confidence * 100).toFixed(1)}%.\n\n` +
          `This is below our threshold.\n` +
          `Add to manual review queue?`
        );
        
        if (shouldManualReview) {
          addToManualReviewQueue(imageFile, extractedText, `Low confidence: ${(confidence * 100).toFixed(1)}%`);
          setOcrProcessing(false);
          return;
        }
      }
      
      const transactions = parseTransactionsFromText(extractedText);
      
      if (transactions.length === 0) {
        addToManualReviewQueue(imageFile, extractedText, 'No transactions detected (Azure)');
        setOcrProcessing(false);
        return;
      }
      
      setParsedTransactions(transactions);
      setShowOcrPreview(true);
      setOcrProcessing(false);
      
      alert(`Azure DI Complete! Found ${transactions.length} transactions (Confidence: ${(confidence * 100).toFixed(1)}%)`);
      
    } catch (error) {
      console.error('Azure DI Error:', error);
      alert('Azure DI failed. Adding to manual review queue...');
      addToManualReviewQueue(imageFile, fallbackText, 'Azure Error: ' + error.message);
      setOcrProcessing(false);
    }
  };

  const fileToBase64 = (file) => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  };

  const pollAzureResults = async (operationLocation, apiKey, maxAttempts = 20) => {
    for (let i = 0; i < maxAttempts; i++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      const response = await fetch(operationLocation, {
        headers: {
          'Ocp-Apim-Subscription-Key': apiKey
        }
      });
      
      const result = await response.json();
      
      if (result.status === 'succeeded') {
        return result.analyzeResult;
      } else if (result.status === 'failed') {
        throw new Error('Azure analysis failed');
      }
      
      setOcrProgress(50 + (i * 2));
    }
    
    throw new Error('Azure analysis timeout');
  };

  const extractTextFromAzure = (analyzeResult) => {
    if (!analyzeResult || !analyzeResult.content) {
      return '';
    }
    return analyzeResult.content;
  };

  const parseTransactionsFromText = (text) => {
    const transactions = [];
    const lines = text.split('\n');

    console.log('=== OCR EXTRACTED TEXT ===');
    console.log(text);
    console.log('=== PARSING LINES ===');

    lines.forEach((line, index) => {
      if (line.trim().length < 15) return;
      
      const lowerLine = line.toLowerCase();
      if (lowerLine.includes('date') && lowerLine.includes('description')) return;
      if (lowerLine.includes('hdfc bank') || lowerLine.includes('account statement')) return;

      console.log(`Line ${index}: ${line}`);

      let dateMatch = null;

      dateMatch = line.match(/(\d{2}\/\d{2}\/\d{4})/);

      if (!dateMatch) {
        dateMatch = line.match(/(\d{2}-\d{2}-\d{4})/);
      }

      if (!dateMatch) {
        dateMatch = line.match(/(\d{4}-\d{2}-\d{2})/);
      }

      if (dateMatch) {
        console.log(`  Found date: ${dateMatch[0]}`);

        const parts = line.split(/\s+/);
        
        const potentialAmounts = [];
        
        parts.forEach(part => {
          const cleaned = part.replace(/[₹$€£,]/g, '');
          
          if (/^\d+\.?\d*$/.test(cleaned)) {
            const num = parseFloat(cleaned);
            if (num >= 10 && num < 10000000) {
              potentialAmounts.push(cleaned);
            }
          }
        });

        console.log(`  Potential amounts: ${potentialAmounts.join(', ')}`);

        if (potentialAmounts.length > 0) {
          const amount = potentialAmounts[potentialAmounts.length - 1];

          let description = line;
          
          description = description.replace(dateMatch[0], '').trim();
          
          potentialAmounts.forEach(amt => {
            const regex = new RegExp(amt.replace('.', '\\.') + '\\b', 'g');
            description = description.replace(regex, '');
          });
          
          description = description.trim();

          if (parseFloat(amount) > 0 && description.length >= 3) {
            transactions.push({
              Date: dateMatch[0],
              Description: description.substring(0, 60),
              'Deposit Amt': amount,
              'Withdrawal Amt': '',
              'Ref No./Cheque No.': `OCR-${Date.now()}-${index}`,
              'Closing Balance': ''
            });
            console.log(`  ✓ Added: ${dateMatch[0]} | ${description} | ₹${amount}`);
          } else {
            console.log(`  ✗ Skipped: invalid data`);
          }
        } else {
          console.log(`  ✗ No valid amounts found`);
        }
      }
    });

    console.log(`=== TOTAL FOUND: ${transactions.length} transactions ===`);
    return transactions;
  };

  const importOcrTransactions = () => {
    if (parsedTransactions.length === 0) {
      alert('No transactions to import!');
      return;
    }

    setParsedData(prev => ({
      ...prev,
      bank: [...prev.bank, ...parsedTransactions]
    }));

    setFiles(prev => ({
      ...prev,
      bank: new File([''], `ocr_extracted_${new Date().toISOString()}.csv`)
    }));

    setShowOcrPreview(false);
    alert(`${parsedTransactions.length} transactions imported! You can now run reconciliation.`);
    setActiveTab('preview');
  };

  // Manual Review Queue
  const addToManualReviewQueue = (file, extractedText, reason) => {
    const reviewItem = {
      id: Date.now(),
      fileName: file.name,
      fileUrl: URL.createObjectURL(file),
      extractedText: extractedText,
      reason: reason,
      addedAt: new Date().toISOString(),
      status: 'pending'
    };
    
    setManualReviewQueue(prev => {
      const updated = [...prev, reviewItem];
      localStorage.setItem('manual_review_queue', JSON.stringify(updated));
      return updated;
    });
    
    alert(`Added to Manual Review Queue.\nReason: ${reason}\n\nGo to Manual Review tab to process it.`);
    setOcrProcessing(false);
    setActiveTab('manual-review');
  };

  const removeFromReviewQueue = (id) => {
    const updated = manualReviewQueue.filter(item => item.id !== id);
    setManualReviewQueue(updated);
    localStorage.setItem('manual_review_queue', JSON.stringify(updated));
  };

  // Save/Load Functions
  const loadSavedReconciliations = () => {
    try {
      const saved = localStorage.getItem('taxsphere_reconciliations');
      if (saved) {
        setSavedReconciliations(JSON.parse(saved));
      }
    } catch (error) {
      console.error('Error loading saved data:', error);
    }
  };

  const saveReconciliation = () => {
    if (!reconciliationResults) {
      alert('No reconciliation to save!');
      return;
    }

    if (!reconciliationName.trim()) {
      alert('Please enter a name for this reconciliation');
      return;
    }

    const savedItem = {
      id: Date.now(),
      name: reconciliationName,
      date: new Date().toISOString(),
      results: reconciliationResults,
      parsedData: parsedData,
      manualMatches: manualMatches
    };

    const updated = [...savedReconciliations, savedItem];
    setSavedReconciliations(updated);
    localStorage.setItem('taxsphere_reconciliations', JSON.stringify(updated));

    alert(`Reconciliation "${reconciliationName}" saved successfully!`);
    setShowSaveModal(false);
    setReconciliationName('');
  };

  const loadReconciliation = (item) => {
    const confirmed = window.confirm(`Load reconciliation "${item.name}"? Current data will be replaced.`);
    if (!confirmed) return;

    setParsedData(item.parsedData);
    setReconciliationResults(item.results);
    setManualMatches(item.manualMatches);
    
    setFiles({
      bank: new File([''], 'loaded_from_save.csv'),
      razorpay: new File([''], 'loaded_from_save.csv'),
      directUpi: new File([''], 'loaded_from_save.csv')
    });

    setActiveTab('results');
    alert(`Loaded: ${item.name}`);
  };

  const deleteReconciliation = (id) => {
    const confirmed = window.confirm('Are you sure you want to delete this reconciliation?');
    if (!confirmed) return;

    const updated = savedReconciliations.filter(item => item.id !== id);
    setSavedReconciliations(updated);
    localStorage.setItem('taxsphere_reconciliations', JSON.stringify(updated));
    alert('Reconciliation deleted!');
  };

  // Load saved data on mount
  useEffect(() => {
    loadSavedReconciliations();
    
    const savedQueue = localStorage.getItem('manual_review_queue');
    if (savedQueue) {
      setManualReviewQueue(JSON.parse(savedQueue));
    }
  }, []);

  const FileUploadCard = ({ type, title, icon: Icon, color, badge }) => (
    <div className={`upload-card ${files[type] ? 'uploaded' : ''}`}>
      <div className="upload-card-header">
        <div className="upload-card-info">
          <div className={`icon-box ${color}`}>
            <Icon className="icon" />
          </div>
          <div>
            <div className="title-row">
              <h3>{title}</h3>
              {badge && <span className="badge">{badge}</span>}
            </div>
            <p className="filename">
              {files[type] ? files[type].name : 'No file selected'}
            </p>
          </div>
        </div>
        {files[type] && <CheckCircle className="check-icon" />}
      </div>
      
      <label className="upload-zone">
        <input
          type="file"
          accept=".csv"
          onChange={(e) => handleFileUpload(type, e)}
          style={{ display: 'none' }}
        />
        <div className="upload-box">
          <Upload className="upload-icon" />
          <p className="upload-text">Click to upload CSV</p>
          <p className="upload-subtext">or drag and drop</p>
        </div>
      </label>
      
      {parsedData[type].length > 0 && (
        <div className="success-box">
          <CheckCircle className="success-icon" />
          {parsedData[type].length} transactions loaded
        </div>
      )}
    </div>
  );

  return (
    <div className="app">
      <div className="header">
        <div className="header-content">
          <div className="header-left">
            <h1>
              <TrendingUp className="header-icon" />
              TaxSphere Reconciliation
            </h1>
            <p>Bank Statement Reconciliation System</p>
          </div>
          <div className="header-right">
            <p className="powered-label">Powered by</p>
            <p className="powered-brand">TaxSphere AI</p>
          </div>
        </div>
      </div>

      <div className="tabs">
        <div className="tabs-content">
          <button
            onClick={() => setActiveTab('ocr')}
            className={`tab ${activeTab === 'ocr' ? 'active' : ''}`}
          >
            <Camera className="tab-icon" />
            OCR Upload
          </button>
          <button
            onClick={() => setActiveTab('upload')}
            className={`tab ${activeTab === 'upload' ? 'active' : ''}`}
          >
            <Upload className="tab-icon" />
            Upload Files
          </button>
          <button
            onClick={() => setActiveTab('preview')}
            className={`tab ${activeTab === 'preview' ? 'active' : ''}`}
          >
            <FileText className="tab-icon" />
            Preview Data
          </button>
          <button
            onClick={() => setActiveTab('manual')}
            className={`tab ${activeTab === 'manual' ? 'active' : ''}`}
          >
            <Link className="tab-icon" />
            Manual Matching
            {manualMatches.length > 0 && (
              <span className="tab-badge">{manualMatches.length}</span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('results')}
            className={`tab ${activeTab === 'results' ? 'active' : ''}`}
          >
            <CheckCircle className="tab-icon" />
            Results
          </button>
          <button
            onClick={() => setActiveTab('history')}
            className={`tab ${activeTab === 'history' ? 'active' : ''}`}
          >
            <FileText className="tab-icon" />
            History
            {savedReconciliations.length > 0 && (
              <span className="tab-badge">{savedReconciliations.length}</span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('manual-review')}
            className={`tab ${activeTab === 'manual-review' ? 'active' : ''}`}
          >
            <Edit className="tab-icon" />
            Manual Review
            {manualReviewQueue.length > 0 && (
              <span className="tab-badge red">{manualReviewQueue.length}</span>
            )}
          </button>

          <button
  onClick={() => setActiveTab('analyze')}
  className={`tab ${activeTab === 'analyze' ? 'active' : ''}`}
>
  <AlertCircle className="tab-icon" />
  Analyze Issues
</button>
        </div>
      </div>

      <div className="main-content">
        {activeTab === 'ocr' && (
          <div className="ocr-section">
            <div className="ocr-header">
              <h2>📷 Extract Transactions from Bank Statement</h2>
              <p>Upload an image of your bank statement. We'll use smart OCR with fallback to Azure DI if needed.</p>
            </div>

            <div className="ocr-upload-card">
              <label className="ocr-upload-zone">
                <input
                  type="file"
                  accept="image/*,.pdf"
                  onChange={handleOcrFileUpload}
                  style={{ display: 'none' }}
                />
                <div className="ocr-upload-box">
                  <Camera className="ocr-upload-icon" />
                  <p className="ocr-upload-text">Click to upload bank statement</p>
                  <p className="ocr-upload-subtext">Supports: JPG, PNG (PDF coming soon)</p>
                </div>
              </label>

              {ocrFile && (
                <div className="ocr-file-info">
                  <FileText className="icon" />
                  <span>{ocrFile.name}</span>
                </div>
              )}

              <button
                onClick={processOCR}
                disabled={!ocrFile || ocrProcessing}
                className="ocr-process-button"
              >
                {ocrProcessing ? (
                  <>
                    <div className="spinner"></div>
                    Processing... {ocrProgress}%
                  </>
                ) : (
                  <>
                    <Camera className="button-icon" />
                    Extract Transactions (Smart OCR)
                  </>
                )}
              </button>
            </div>

            {extractedText && (
              <div className="ocr-results">
                <h3>📝 Extracted Text Preview</h3>
                <div className="ocr-text-box">
                  <pre>{extractedText.substring(0, 500)}...</pre>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'upload' && (
          <div>
            <div className="info-banner">
              <p>
                <strong>Reconciliation Flow:</strong> Upload bank statement (main source) and match with Razorpay settlements + Direct UPI transactions
              </p>
            </div>

            <div className="upload-grid">
              <FileUploadCard
                type="bank"
                title="Bank Statement"
                icon={Building2}
                color="green"
                badge="PRIMARY"
              />
              <FileUploadCard
                type="razorpay"
                title="Razorpay Report"
                icon={CreditCard}
                color="blue"
              />
              <FileUploadCard
                type="directUpi"
                title="Direct UPI"
                icon={Smartphone}
                color="purple"
              />
            </div>

            <button
              onClick={performReconciliation}
              disabled={!files.bank || !files.razorpay || !files.directUpi || loading}
              className="reconcile-button"
            >
              {loading ? (
                <>
                  <div className="spinner"></div>
                  Processing...
                </>
              ) : (
                <>
                  <TrendingUp className="button-icon" />
                  Start Reconciliation
                </>
              )}
            </button>
          </div>
        )}

        {activeTab === 'preview' && (
          <div className="preview-section">
            {parsedData.bank.length > 0 && (
              <div className="preview-card">
                <h3>
                  <Building2 className="preview-icon green" />
                  Bank Statement Preview
                </h3>
                <div className="table-container">
                  <table>
                    <thead>
                      <tr>
                        {Object.keys(parsedData.bank[0]).slice(0, 6).map((key, i) => (
                          <th key={i}>{key}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {parsedData.bank.slice(0, 8).map((row, i) => (
                        <tr key={i}>
                          {Object.values(row).slice(0, 6).map((val, j) => (
                            <td key={j}>{val}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="table-footer">Showing 8 of {parsedData.bank.length} records</p>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'manual' && (
          <div className="manual-matching-section">
            <div className="manual-header">
              <h2>Manual Transaction Matching</h2>
              <p>Select one transaction from each side to create a manual match</p>
            </div>

            {manualMatches.length > 0 && (
              <div className="manual-matches-list">
                <h3>
                  <CheckCircle className="icon green" />
                  Manual Matches ({manualMatches.length})
                </h3>
                <div className="matches-grid">
                  {manualMatches.map((match, i) => (
                    <div key={i} className="match-card">
                      <div className="match-info">
                        <span className={`match-badge ${match.source === 'Razorpay' ? 'blue' : 'purple'}`}>
                          {match.source}
                        </span>
                        <p className="match-amount">₹{match.amount.toFixed(2)}</p>
                        <p className="match-date">{match.date}</p>
                        <p className="match-ref">{match.refNo}</p>
                      </div>
                      <button
                        onClick={() => removeManualMatch(i)}
                        className="remove-button"
                        title="Remove match"
                      >
                        <Trash2 className="icon-sm" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="matching-container">
              <div className="matching-column">
                <h3>
                  <XCircle className="icon red" />
                  Unreconciled Bank Transactions
                </h3>
                {reconciliationResults?.unreconciledBank.length > 0 ? (
                  <div className="transaction-list">
                    {reconciliationResults.unreconciledBank.map((item, i) => (
                      <div
                        key={i}
                        className={`transaction-item ${selectedBankTxn?.date === item.date && selectedBankTxn?.bankTransaction['Ref No./Cheque No.'] === item.bankTransaction['Ref No./Cheque No.'] ? 'selected' : ''}`}
                        onClick={() => selectBankTransaction(item)}
                      >
                        <div className="transaction-header">
                          <span className="transaction-amount">₹{item.amount.toFixed(2)}</span>
                          <span className="transaction-date">{item.date}</span>
                        </div>
                        <p className="transaction-desc">{item.description}</p>
                        <p className="transaction-ref">{item.bankTransaction['Ref No./Cheque No.']}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="empty-state">
                    <p>No unreconciled bank transactions</p>
                    <p className="empty-subtext">Run reconciliation first</p>
                  </div>
                )}
              </div>

              <div className="matching-center">
                <div className="match-button-container">
                  <button
                    onClick={createManualMatch}
                    disabled={!selectedBankTxn || !selectedPaymentTxn}
                    className="match-button"
                  >
                    <Link className="icon" />
                    Create Match
                  </button>
                  {selectedBankTxn && (
                    <div className="selection-info">
                      <p>Bank: ₹{selectedBankTxn.amount.toFixed(2)}</p>
                    </div>
                  )}
                  {selectedPaymentTxn && (
                    <div className="selection-info">
                      <p>Payment: ₹{normalizeAmount(
                        selectedPaymentTxn.source === 'Razorpay' 
                          ? selectedPaymentTxn.transaction.transaction['Net Amount (INR)']
                          : selectedPaymentTxn.transaction.transaction['Amount (INR)']
                      ).toFixed(2)}</p>
                    </div>
                  )}
                </div>
              </div>

              <div className="matching-column">
                <h3>
                  <AlertCircle className="icon orange" />
                  Unmatched Payments
                </h3>
                {reconciliationResults?.unmatched.length > 0 ? (
                  <div className="transaction-list">
                    {reconciliationResults.unmatched
                      .filter(item => item.reason !== 'Payment Failed')
                      .map((item, i) => (
                        <div
                          key={i}
                          className={`transaction-item ${selectedPaymentTxn?.transaction === item ? 'selected' : ''}`}
                          onClick={() => selectPaymentTransaction(item, item.source)}
                        >
                          <div className="transaction-header">
                            <span className={`source-tag ${item.source === 'Razorpay' ? 'blue' : 'purple'}`}>
                              {item.source}
                            </span>
                            <span className="transaction-amount">₹{item.amount.toFixed(2)}</span>
                          </div>
                          <p className="transaction-desc">
                            {item.transaction['Payment ID'] || item.transaction['Transaction ID'] || item.transaction['Order ID']}
                          </p>
                          <p className="transaction-reason">{item.reason}</p>
                        </div>
                      ))}
                  </div>
                ) : (
                  <div className="empty-state">
                    <p>No unmatched payments</p>
                    <p className="empty-subtext">Run reconciliation first</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'results' && reconciliationResults && (
  <div>
  {reconciliationResults.unreconciledBank.length > 0 && (
      <div className="ai-matching-section" style={{
        background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
        borderRadius: '12px',
        padding: '24px',
        marginBottom: '24px',
        color: 'white'
      }}>
        <h3 style={{ margin: '0 0 8px 0', fontSize: '20px' }}>
          🤖 AI-Powered Matching
        </h3>
        <p style={{ margin: '0 0 16px 0', opacity: 0.9 }}>
          Let AI analyze your {reconciliationResults.unreconciledBank.length} unmatched 
          transactions and find potential matches
        </p>
        <button
          onClick={runAIMatching}
          disabled={aiProcessing}
          style={{
            background: 'white',
            color: '#667eea',
            border: 'none',
            padding: '12px 24px',
            borderRadius: '8px',
            fontSize: '16px',
            fontWeight: '600',
            cursor: aiProcessing ? 'not-allowed' : 'pointer',
            opacity: aiProcessing ? 0.6 : 1
          }}
        >
          {aiProcessing ? '🔄 AI Analyzing...' : '🚀 Run AI Matching'}
        </button>
        
        {aiMatches.length > 0 && (
          <div style={{
            background: 'rgba(255,255,255,0.2)',
            borderRadius: '8px',
            padding: '12px',
            marginTop: '16px'
          }}>
            ✅ AI found {aiMatches.length} potential matches! Review them below.
          </div>
        )}
      </div>
    )}
    <div className="export-section">
      <h3 className="export-title">Export Reports</h3>
      <div className="export-buttons">
        <button onClick={exportMatchedTransactions} className="export-btn green">
          <FileText className="export-icon" />
          <div>
            <p className="export-btn-title">Matched Transactions</p>
            <p className="export-btn-subtitle">{reconciliationResults.matched.length} records</p>
          </div>
        </button>
        <button onClick={exportUnmatchedTransactions} className="export-btn orange">
          <FileText className="export-icon" />
          <div>
            <p className="export-btn-title">Unmatched Transactions</p>
            <p className="export-btn-subtitle">{reconciliationResults.unmatched.length} records</p>
          </div>
        </button>
        <button onClick={exportUnreconciledBank} className="export-btn red">
          <FileText className="export-icon" />
          <div>
            <p className="export-btn-title">Unreconciled Bank</p>
            <p className="export-btn-subtitle">{reconciliationResults.unreconciledBank.length} records</p>
          </div>
        </button>
        <button onClick={exportFullReport} className="export-btn blue">
          <FileText className="export-icon" />
          <div>
            <p className="export-btn-title">Full Report</p>
            <p className="export-btn-subtitle">Complete summary</p>
          </div>
        </button>
      </div>
    </div>

    <div className="save-section">
      <button onClick={() => setShowSaveModal(true)} className="save-reconciliation-btn">
        <Upload className="button-icon" />
        Save This Reconciliation
      </button>
    </div>

    <div className="summary-grid">
      <div className="summary-card blue">
        <p className="summary-label">Total Bank Credits</p>
        <p className="summary-value">₹{reconciliationResults.summary.totalBankCredits}</p>
        <p className="summary-sub">{parsedData.bank.length} transactions</p>
      </div>

      <div className="summary-card green">
        <p className="summary-label">Matched Amount</p>
        <p className="summary-value">₹{reconciliationResults.summary.totalMatched}</p>
        <p className="summary-sub">
          {reconciliationResults.summary.matchedCount} matched ({reconciliationResults.summary.matchPercentage}%)
          {reconciliationResults.summary.manualMatchCount > 0 && (
            <span> • {reconciliationResults.summary.manualMatchCount} manual</span>
          )}
        </p>
      </div>

      <div className="summary-card orange">
        <p className="summary-label">Unmatched</p>
        <p className="summary-value">{reconciliationResults.summary.unmatchedCount}</p>
        <p className="summary-sub">Pending/Failed payments</p>
      </div>

      <div className="summary-card red">
        <p className="summary-label">Unreconciled Bank</p>
        <p className="summary-value">{reconciliationResults.summary.unreconciledBankCount}</p>
        <p className="summary-sub">Source unknown</p>
      </div>
    </div>

    {/* NEW: Match Type Breakdown */}
    <div className="match-breakdown-section">
      <h3 className="breakdown-title">Match Type Breakdown</h3>
      <div className="match-type-badges">
        <div className="badge-item exact-badge-item">
          <span className="badge-icon">✓</span>
          <div className="badge-info">
            <span className="badge-count">{reconciliationResults.summary.exactMatchCount || 0}</span>
            <span className="badge-label">Exact Matches</span>
          </div>
        </div>
        
        <div className="badge-item fuzzy-badge-item">
          <span className="badge-icon">⚠️</span>
          <div className="badge-info">
            <span className="badge-count">{reconciliationResults.summary.fuzzyMatchCount || 0}</span>
            <span className="badge-label">Fuzzy Matches</span>
          </div>
        </div>
        
        <div className="badge-item manual-badge-item">
          <span className="badge-icon">👤</span>
          <div className="badge-info">
            <span className="badge-count">{reconciliationResults.summary.manualMatchCount || 0}</span>
            <span className="badge-label">Manual Matches</span>
          </div>
        </div>

        <div className="badge-item ai-badge-item" style={{
  background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
  color: 'white'
}}>
  <span className="badge-icon">🤖</span>
  <div className="badge-info">
    <span className="badge-count">
      {reconciliationResults.matched.filter(m => m.matchType === 'ai').length || 0}
    </span>
    <span className="badge-label">AI Matches</span>
  </div>
</div>
      </div>
      
      {/* Warning for fuzzy matches */}
      {reconciliationResults.summary.fuzzyMatchCount > 0 && (
        <div className="fuzzy-warning">
          <AlertCircle className="warning-icon" />
          <div>
            <strong>Review Recommended:</strong> {reconciliationResults.summary.fuzzyMatchCount} transaction(s) matched using fuzzy logic. 
            Please verify these matches manually for accuracy.
          </div>
        </div>
      )}
    </div>

    {/* Unreconciled Bank Transactions with Smart Suggestions */}
<div className="results-card">
  <h3>
    <AlertCircle className="results-icon red" />
    Unreconciled Bank Transactions ({reconciliationResults.unreconciledBank.length})
  </h3>
  
  {reconciliationResults.unreconciledBank.length === 0 ? (
    <div className="empty-state">
      <CheckCircle size={48} color="#28a745" />
      <p>All bank transactions have been reconciled! 🎉</p>
    </div>
  ) : (
    <div className="unreconciled-list">
      {reconciliationResults.unreconciledBank.map((item, idx) => {
        const txnKey = `${item.date}_${item.amount}_${idx}`;
        const hasSuggestions = matchSuggestions[txnKey]?.suggestions?.length > 0;
        
        return (
          <div key={idx} className="unreconciled-item">
            {/* Transaction Details */}
            <div className="unreconciled-header">
              <div className="unreconciled-info">
                <div className="unreconciled-date-amount">
                  <span className="unreconciled-date">📅 {item.date}</span>
                  <span className="unreconciled-amount">₹{item.amount.toFixed(2)}</span>
                </div>
                <div className="unreconciled-description">
                  {item.description}
                </div>
                <div className="unreconciled-reason">
                  <span className="reason-badge">{item.reason}</span>
                </div>
              </div>
              
              {hasSuggestions && (
                <div className="suggestions-indicator">
                  <span className="suggestion-count">
                    💡 {matchSuggestions[txnKey].suggestions.length} suggestion{matchSuggestions[txnKey].suggestions.length > 1 ? 's' : ''}
                  </span>
                </div>
              )}
            </div>
            
            {/* Smart Suggestions */}
            {hasSuggestions && (
              <div className="suggestions-container">
                <div className="suggestions-header">
                  <span>Suggested Matches (Click "Match This" to accept):</span>
                </div>
                
                <div className="suggestions-list">
                  {matchSuggestions[txnKey].suggestions.map((suggestion, sIdx) => (
                    <div 
                      key={sIdx} 
                      className={`suggestion-card ${
                        suggestion.score >= 80 ? 'high-confidence' :
                        suggestion.score >= 60 ? 'medium-confidence' :
                        'low-confidence'
                      }`}
                    >
                      {/* Confidence Score */}
                      <div className="suggestion-score">
                        <div className="score-circle" style={{
                          background: suggestion.score >= 80 ? '#28a745' :
                                    suggestion.score >= 60 ? '#ffc107' : '#ff9800'
                        }}>
                          {suggestion.score}%
                        </div>
                      </div>
                      
                      {/* Suggestion Details */}
                      <div className="suggestion-details">
                        <div className="suggestion-source">
                          <span className={`source-badge ${
                            suggestion.source === 'Razorpay' ? 'blue' : 'purple'
                          }`}>
                            {suggestion.source}
                          </span>
                        </div>
                        
                        <div className="suggestion-info">
                          <div className="suggestion-amount">
                            ₹{suggestion.amount.toFixed(2)}
                            {parseFloat(suggestion.amountDiff) > 0 && (
                              <span className="amount-diff">
                                ({suggestion.amountDiff}% diff)
                              </span>
                            )}
                          </div>
                          <div className="suggestion-date">
                            📅 {suggestion. date || 'No date'}
                          </div>
                          <div className="suggestion-description">
                            {suggestion.description}
                          </div>
                        </div>
                        
                        {/* Reasons */}
                        <div className="suggestion-reasons">
                          {suggestion.reasons.map((reason, rIdx) => (
                            <span key={rIdx} className="reason-tag">
                              ✓ {reason}
                            </span>
                          ))}
                        </div>
                      </div>
                      
                      {/* Action Buttons */}
                      <div className="suggestion-actions">
                        <button
                          className="btn-accept-suggestion"
                          onClick={() => acceptSuggestion(item, suggestion)}
                        >
                          ✓ Match This
                        </button>
                        <button
                          className="btn-reject-suggestion"
                          onClick={() => rejectSuggestion(txnKey, sIdx)}
                        >
                          ✗ Ignore
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            
            {/* No suggestions available */}
            {!hasSuggestions && (
              <div className="no-suggestions">
                <p>💭 No similar transactions found. Manual matching may be required.</p>
                <button 
                  className="btn-manual-match"
                  onClick={() => {
                    setActiveTab('manual-matching');
                    selectBankTransaction(item);
                  }}
                >
                  📝 Go to Manual Match →
                </button>
              </div>
            )}
          </div>
        );
      })}

      {/* AI Match Suggestions */}
{/* AI Match Suggestions - FIXED WITH SAFETY CHECKS */}
{aiMatches && aiMatches.length > 0 && (
  <div className="ai-suggestions-section" style={{
    background: 'white',
    borderRadius: '12px',
    padding: '24px',
    marginTop: '24px',
    boxShadow: '0 2px 8px rgba(0,0,0,0.1)'
  }}>
    <h3 style={{ color: '#667eea', marginTop: 0 }}>
      🤖 AI Match Suggestions ({aiMatches.length})
    </h3>
    
    {aiMatches.map((match, idx) => {
      // Safety check - extract bank index from bankId
      const bankIndex = parseInt(match.bankId);
      
      // Safely get the bank transaction
      const bankTxn = reconciliationResults?.unreconciledBank?.[bankIndex];
      
      // Skip if transaction not found
      if (!bankTxn) {
        console.warn(`Bank transaction not found for index ${bankIndex}`);
        return null;
      }
      
      return (
        <div key={idx} style={{
          background: match.confidence >= 85 ? '#f0fdf4' : '#fffbeb',
          border: `2px solid ${match.confidence >= 85 ? '#22c55e' : '#f59e0b'}`,
          borderRadius: '8px',
          padding: '16px',
          marginBottom: '16px'
        }}>
          {/* Confidence Badge */}
          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '12px'
          }}>
            <div style={{
              background: match.confidence >= 85 ? '#22c55e' : '#f59e0b',
              color: 'white',
              padding: '4px 12px',
              borderRadius: '12px',
              fontSize: '14px',
              fontWeight: '600'
            }}>
              {match.confidence}% Confidence
            </div>
            <div style={{ fontSize: '14px', color: '#6b7280' }}>
              Match Type: {match.matchType === 'razorpay' ? '💳 Razorpay' : '📱 UPI'}
            </div>
          </div>
          
          {/* Transaction Details */}
          <div style={{ marginBottom: '12px' }}>
            <strong>Bank Transaction:</strong>
            <div style={{ fontSize: '14px', color: '#6b7280', marginTop: '4px' }}>
              ₹{bankTxn.amount} • {bankTxn.date} • {bankTxn.description}
            </div>
          </div>
          
          {/* AI Reasoning */}
          <div style={{
            background: 'white',
            padding: '12px',
            borderRadius: '6px',
            marginBottom: '12px'
          }}>
            <strong style={{ fontSize: '14px' }}>💡 AI's Reasoning:</strong>
            <p style={{ margin: '8px 0 0 0', fontSize: '14px', lineHeight: '1.6' }}>
              {match.reasoning || 'No reasoning provided'}
            </p>
          </div>
          
          {/* Matching Factors */}
          {match.factors && match.factors.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
              {match.factors.map((factor, i) => (
                <span key={i} style={{
                  background: '#e0e7ff',
                  color: '#4f46e5',
                  padding: '4px 8px',
                  borderRadius: '4px',
                  fontSize: '12px'
                }}>
                  {factor.replace(/_/g, ' ')}
                </span>
              ))}
            </div>
          )}
          
          {/* Action Buttons */}
          <div style={{ display: 'flex', gap: '12px' }}>
            <button
  onClick={() => acceptAIMatch(match, idx)}
  style={{
    background: '#22c55e',
    color: 'white',
    border: 'none',
    padding: '8px 16px',
    borderRadius: '6px',
    cursor: 'pointer',
    fontSize: '14px',
    fontWeight: '600'
  }}
>
  ✅ Accept Match
</button>
            <button
              onClick={() => {
                setAiMatches(prev => prev.filter((_, i) => i !== idx));
              }}
              style={{
                background: '#ef4444',
                color: 'white',
                border: 'none',
                padding: '8px 16px',
                borderRadius: '6px',
                cursor: 'pointer',
                fontSize: '14px',
                fontWeight: '600'
              }}
            >
              ❌ Reject
            </button>
          </div>
        </div>
      );
    }).filter(Boolean)} {/* Remove null entries */}
  </div>
)}
    </div>
  )}
</div>
  </div>
)}

        {activeTab === 'history' && (
          <div className="history-section">
            <div className="history-header">
              <h2>📚 Saved Reconciliations</h2>
              <p>Load previous reconciliations or delete old ones</p>
            </div>

            {savedReconciliations.length === 0 ? (
              <div className="empty-history">
                <FileText className="empty-icon" />
                <p>No saved reconciliations yet</p>
                <p className="empty-subtext">Complete a reconciliation and save it from the Results tab</p>
              </div>
            ) : (
              <div className="history-grid">
                {savedReconciliations.map(item => (
                  <div key={item.id} className="history-card">
                    <div className="history-card-header">
                      <h3>{item.name}</h3>
                      <span className="history-date">
                        {new Date(item.date).toLocaleDateString()}
                      </span>
                    </div>
                    <div className="history-card-body">
                      <div className="history-stat">
                        <span className="stat-label">Matched:</span>
                        <span className="stat-value green">{item.results.summary.matchedCount}</span>
                      </div>
                      <div className="history-stat">
                        <span className="stat-label">Unmatched:</span>
                        <span className="stat-value orange">{item.results.summary.unmatchedCount}</span>
                      </div>
                      <div className="history-stat">
                        <span className="stat-label">Total Amount:</span>
                        <span className="stat-value">₹{item.results.summary.totalBankCredits}</span>
                      </div>
                    </div>
                    <div className="history-card-footer">
                      <button onClick={() => loadReconciliation(item)} className="history-btn load">
                        <Eye className="icon-sm" />
                        Load
                      </button>
                      <button onClick={() => deleteReconciliation(item.id)} className="history-btn delete">
                        <Trash2 className="icon-sm" />
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'manual-review' && (
          <div className="manual-review-section">
            <div className="manual-review-header">
              <h2>✏️ Manual Review Queue</h2>
              <p>Documents that need human verification due to low OCR confidence</p>
            </div>

            {manualReviewQueue.length === 0 ? (
              <div className="empty-state">
                <CheckCircle className="empty-icon" />
                <p>No documents in review queue</p>
                <p className="empty-subtext">All OCR processing successful!</p>
              </div>
            ) : (
              <div className="review-queue-list">
                {manualReviewQueue.map(item => (
                  <div key={item.id} className="review-queue-item">
                    <div className="review-item-header">
                      <div>
                        <h3>{item.fileName}</h3>
                        <span className="review-reason">{item.reason}</span>
                      </div>
                      <span className="review-date">
                        {new Date(item.addedAt).toLocaleString()}
                      </span>
                    </div>
                    
                    <div className="review-item-content">
                      <div className="review-image">
                        <img src={item.fileUrl} alt="Document" />
                      </div>
                      
                      <div className="review-text">
                        <h4>Extracted Text:</h4>
                        <pre>{item.extractedText || 'No text extracted - complete OCR failure'}</pre>
                      </div>
                    </div>
                    
                    <div className="review-item-actions">
                      <button 
                        onClick={() => {
                          alert('Manual entry interface - Coming soon!\n\nFor now, you can:\n1. View the image\n2. Type transactions manually in Upload tab');
                        }}
                        className="review-btn edit"
                      >
                        <Edit className="icon-sm" />
                        Enter Manually
                      </button>
                      <button 
                        onClick={() => removeFromReviewQueue(item.id)}
                        className="review-btn delete"
                      >
                        <Trash2 className="icon-sm" />
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'analyze' && (
  <div className="analyze-section">
    <TestAnalyzer />
  </div>
)}
      </div>

      {showSaveModal && (
        <div className="modal-overlay" onClick={() => setShowSaveModal(false)}>
          <div className="modal-content small" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>💾 Save Reconciliation</h2>
              <button onClick={() => setShowSaveModal(false)} className="modal-close">×</button>
            </div>
            
            <div className="modal-body">
              <p className="modal-info">
                Give this reconciliation a name so you can load it later.
              </p>
              
              <input
                type="text"
                value={reconciliationName}
                onChange={(e) => setReconciliationName(e.target.value)}
                placeholder="e.g., December 2024 Reconciliation"
                className="save-input"
                onKeyPress={(e) => e.key === 'Enter' && saveReconciliation()}
              />
            </div>

            <div className="modal-footer">
              <button onClick={() => setShowSaveModal(false)} className="modal-btn cancel">
                Cancel
              </button>
              <button onClick={saveReconciliation} className="modal-btn import">
                <CheckCircle className="icon-sm" />
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {showOcrPreview && (
        <div className="modal-overlay" onClick={() => setShowOcrPreview(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>📊 Review Extracted Transactions</h2>
              <button onClick={() => setShowOcrPreview(false)} className="modal-close">×</button>
            </div>
            
            <div className="modal-body">
              <p className="modal-info">
                Found {parsedTransactions.length} transactions. Review and edit if needed, then import.
              </p>
              
              <div className="table-container">
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Description</th>
                      <th>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parsedTransactions.map((txn, i) => (
                      <tr key={i}>
                        <td>{txn.Date}</td>
                        <td>{txn.Description}</td>
                        <td>₹{txn['Deposit Amt']}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="modal-footer">
              <button onClick={() => setShowOcrPreview(false)} className="modal-btn cancel">
                Cancel
              </button>
              <button onClick={importOcrTransactions} className="modal-btn import">
                <CheckCircle className="icon-sm" />
                Import {parsedTransactions.length} Transactions
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;