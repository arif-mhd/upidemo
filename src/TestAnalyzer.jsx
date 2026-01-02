// TestAnalyzer.jsx
import React, { useState } from 'react';
import { AlertCircle, CheckCircle, TrendingUp } from 'lucide-react';

function TestAnalyzer() {
  const [analysis, setAnalysis] = useState(null);

  const analyzeCurrentData = () => {
    // Get data from your existing app state (stored in localStorage by your app)
    const bankData = JSON.parse(localStorage.getItem('parsedBankData') || '[]');
    const razorpayData = JSON.parse(localStorage.getItem('parsedRazorpayData') || '[]');
    const upiData = JSON.parse(localStorage.getItem('parsedUpiData') || '[]');
    const results = JSON.parse(localStorage.getItem('reconciliationResults') || 'null');

    console.log('Analyzing:', { bankData, razorpayData, upiData, results });

    if (!results) {
      alert('Please run reconciliation first from the Upload Files tab!');
      return;
    }

    // Analyze unreconciled items
    const issues = analyzeIssues(results, bankData, razorpayData, upiData);
    setAnalysis(issues);
  };

  const analyzeIssues = (results, bank, razorpay, upi) => {
    const issues = {
      amountIssues: [],
      timeIssues: [],
      utrIssues: [],
      missingData: []
    };

    // Check unreconciled bank transactions
    results.unreconciledBank.forEach(item => {
      const bankTxn = item.bankTransaction;
      const amount = parseFloat(item.amount);

      // Look for similar amounts in Razorpay (net amount)
      razorpay.forEach(rzp => {
        const netAmount = parseFloat((rzp['Net Amount (INR)'] || '0').replace(/,/g, ''));
        const grossAmount = parseFloat((rzp['Amount (INR)'] || '0').replace(/,/g, ''));
        const diff = Math.abs(amount - netAmount);
        const percentDiff = (diff / netAmount) * 100;

        if (percentDiff < 3 && percentDiff > 0) {
          issues.amountIssues.push({
            type: 'Fee Discrepancy',
            bankAmount: amount,
            razorpayNet: netAmount,
            razorpayGross: grossAmount,
            difference: diff.toFixed(2),
            percentDiff: percentDiff.toFixed(2),
            bankDesc: bankTxn['Description'],
            razorpayId: rzp['Payment ID']
          });
        }
      });

      // Check for missing UTR
      const refNo = bankTxn['Ref No./Cheque No.'] || '';
      const desc = bankTxn['Description'] || '';
      if (refNo.length < 10 && !desc.includes('UTR')) {
        issues.utrIssues.push({
          type: 'Missing UTR',
          date: item.date,
          amount: amount,
          description: desc,
          refNo: refNo
        });
      }
    });

    // Check for payments without settlement
    razorpay.forEach(rzp => {
      if (rzp['Status'] === 'captured' && !rzp['Settlement UTR']) {
        issues.missingData.push({
          type: 'Not Settled',
          paymentId: rzp['Payment ID'],
          amount: rzp['Amount (INR)'],
          createdAt: rzp['Created At'],
          status: rzp['Status']
        });
      }
    });

    return issues;
  };

  const getTotalIssues = () => {
    if (!analysis) return 0;
    return analysis.amountIssues.length + 
           analysis.timeIssues.length + 
           analysis.utrIssues.length + 
           analysis.missingData.length;
  };

  return (
    <div style={{ padding: '20px' }}>
      <div style={{ 
        background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
        borderRadius: '12px',
        padding: '24px',
        color: 'white',
        marginBottom: '24px'
      }}>
        <h2 style={{ margin: '0 0 8px 0', fontSize: '24px' }}>
          🔍 Transaction Issue Analyzer
        </h2>
        <p style={{ margin: 0, opacity: 0.9 }}>
          Deep dive analysis of unmatched transactions
        </p>
      </div>

      <button
        onClick={analyzeCurrentData}
        style={{
          background: '#3b82f6',
          color: 'white',
          border: 'none',
          padding: '12px 24px',
          borderRadius: '8px',
          fontSize: '16px',
          fontWeight: '600',
          cursor: 'pointer',
          marginBottom: '20px'
        }}
      >
        🚀 Analyze Current Reconciliation
      </button>

      {analysis && (
        <div>
          {/* Summary */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
            gap: '16px',
            marginBottom: '24px'
          }}>
            <div style={{
              background: 'white',
              borderRadius: '12px',
              padding: '20px',
              textAlign: 'center',
              boxShadow: '0 2px 8px rgba(0,0,0,0.1)'
            }}>
              <h3 style={{ margin: '0 0 12px 0', fontSize: '14px', color: '#6b7280' }}>
                TOTAL ISSUES FOUND
              </h3>
              <p style={{ fontSize: '36px', fontWeight: '700', margin: 0, color: '#f59e0b' }}>
                {getTotalIssues()}
              </p>
            </div>

            <div style={{
              background: 'white',
              borderRadius: '12px',
              padding: '20px',
              textAlign: 'center',
              boxShadow: '0 2px 8px rgba(0,0,0,0.1)'
            }}>
              <h3 style={{ margin: '0 0 12px 0', fontSize: '14px', color: '#6b7280' }}>
                AMOUNT ISSUES
              </h3>
              <p style={{ fontSize: '36px', fontWeight: '700', margin: 0, color: '#ef4444' }}>
                {analysis.amountIssues.length}
              </p>
            </div>

            <div style={{
              background: 'white',
              borderRadius: '12px',
              padding: '20px',
              textAlign: 'center',
              boxShadow: '0 2px 8px rgba(0,0,0,0.1)'
            }}>
              <h3 style={{ margin: '0 0 12px 0', fontSize: '14px', color: '#6b7280' }}>
                UTR ISSUES
              </h3>
              <p style={{ fontSize: '36px', fontWeight: '700', margin: 0, color: '#f59e0b' }}>
                {analysis.utrIssues.length}
              </p>
            </div>

            <div style={{
              background: 'white',
              borderRadius: '12px',
              padding: '20px',
              textAlign: 'center',
              boxShadow: '0 2px 8px rgba(0,0,0,0.1)'
            }}>
              <h3 style={{ margin: '0 0 12px 0', fontSize: '14px', color: '#6b7280' }}>
                MISSING DATA
              </h3>
              <p style={{ fontSize: '36px', fontWeight: '700', margin: 0, color: '#6366f1' }}>
                {analysis.missingData.length}
              </p>
            </div>
          </div>

          {/* Amount Issues */}
          {analysis.amountIssues.length > 0 && (
            <div style={{
              background: 'white',
              borderRadius: '12px',
              padding: '20px',
              marginBottom: '16px',
              boxShadow: '0 2px 8px rgba(0,0,0,0.1)'
            }}>
              <h3 style={{ color: '#ef4444', marginTop: 0 }}>
                💰 Amount Issues ({analysis.amountIssues.length})
              </h3>
              {analysis.amountIssues.slice(0, 5).map((issue, i) => (
                <div key={i} style={{
                  background: '#fef2f2',
                  border: '1px solid #fee2e2',
                  borderRadius: '8px',
                  padding: '12px',
                  marginBottom: '8px'
                }}>
                  <div style={{ fontWeight: '600', marginBottom: '4px' }}>
                    {issue.type}
                  </div>
                  <div style={{ fontSize: '14px', color: '#6b7280' }}>
                    Bank: ₹{issue.bankAmount} | Razorpay Net: ₹{issue.razorpayNet} | 
                    Diff: ₹{issue.difference} ({issue.percentDiff}%)
                  </div>
                  <div style={{ fontSize: '12px', color: '#9ca3af', marginTop: '4px' }}>
                    {issue.bankDesc}
                  </div>
                </div>
              ))}
              {analysis.amountIssues.length > 5 && (
                <p style={{ color: '#6b7280', fontStyle: 'italic' }}>
                  + {analysis.amountIssues.length - 5} more
                </p>
              )}
            </div>
          )}

          {/* UTR Issues */}
          {analysis.utrIssues.length > 0 && (
            <div style={{
              background: 'white',
              borderRadius: '12px',
              padding: '20px',
              marginBottom: '16px',
              boxShadow: '0 2px 8px rgba(0,0,0,0.1)'
            }}>
              <h3 style={{ color: '#f59e0b', marginTop: 0 }}>
                🔢 UTR Issues ({analysis.utrIssues.length})
              </h3>
              {analysis.utrIssues.slice(0, 5).map((issue, i) => (
                <div key={i} style={{
                  background: '#fffbeb',
                  border: '1px solid #fef3c7',
                  borderRadius: '8px',
                  padding: '12px',
                  marginBottom: '8px'
                }}>
                  <div style={{ fontWeight: '600', marginBottom: '4px' }}>
                    {issue.type} - ₹{issue.amount}
                  </div>
                  <div style={{ fontSize: '14px', color: '#6b7280' }}>
                    Date: {issue.date} | Ref: {issue.refNo || 'None'}
                  </div>
                  <div style={{ fontSize: '12px', color: '#9ca3af', marginTop: '4px' }}>
                    {issue.description}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Missing Data */}
          {analysis.missingData.length > 0 && (
            <div style={{
              background: 'white',
              borderRadius: '12px',
              padding: '20px',
              marginBottom: '16px',
              boxShadow: '0 2px 8px rgba(0,0,0,0.1)'
            }}>
              <h3 style={{ color: '#6366f1', marginTop: 0 }}>
                ❓ Missing Settlement Data ({analysis.missingData.length})
              </h3>
              {analysis.missingData.slice(0, 5).map((issue, i) => (
                <div key={i} style={{
                  background: '#eff6ff',
                  border: '1px solid #dbeafe',
                  borderRadius: '8px',
                  padding: '12px',
                  marginBottom: '8px'
                }}>
                  <div style={{ fontWeight: '600', marginBottom: '4px' }}>
                    Payment not yet settled
                  </div>
                  <div style={{ fontSize: '14px', color: '#6b7280' }}>
                    Payment ID: {issue.paymentId} | Amount: ₹{issue.amount}
                  </div>
                  <div style={{ fontSize: '12px', color: '#9ca3af', marginTop: '4px' }}>
                    Created: {issue.createdAt} | Status: {issue.status}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Recommendations */}
          <div style={{
            background: '#ecfdf5',
            border: '2px solid #10b981',
            borderRadius: '12px',
            padding: '20px'
          }}>
            <h3 style={{ color: '#065f46', marginTop: 0 }}>
              🎯 Recommendations
            </h3>
            <ul style={{ color: '#047857', lineHeight: '1.8', paddingLeft: '24px' }}>
              {analysis.amountIssues.length > 0 && (
                <li>
                  ✅ <strong>{analysis.amountIssues.length} transactions</strong> have fee-related amount mismatches. 
                  Consider matching bank deposits with Razorpay <strong>Net Amount</strong> instead of gross amount.
                </li>
              )}
              {analysis.utrIssues.length > 0 && (
                <li>
                  ✅ <strong>{analysis.utrIssues.length} bank transactions</strong> have missing or invalid UTR numbers. 
                  Improve UTR extraction from description field.
                </li>
              )}
              {analysis.missingData.length > 0 && (
                <li>
                  ⚠️ <strong>{analysis.missingData.length} Razorpay payments</strong> don't have settlement information yet. 
                  These will auto-match once settled.
                </li>
              )}
              {getTotalIssues() === 0 && (
                <li>
                  🎉 No issues found! All unmatched transactions require manual review or are genuinely unreconcilable.
                </li>
              )}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

export default TestAnalyzer;