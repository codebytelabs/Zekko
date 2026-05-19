// Content script for Zekko Wallet Extension
// Injects web3 API into web pages

(function() {
    'use strict';

    // Inject Zekko provider into window
    const zekkoProvider = {
        isZekko: true,
        network: 'testnet',
        
        async request(params) {
            return new Promise((resolve, reject) => {
                chrome.runtime.sendMessage({
                    action: params.method,
                    params: params.params || []
                }, (response) => {
                    if (response && response.success) {
                        resolve(response.result);
                    } else {
                        reject(new Error(response?.error || 'Request failed'));
                    }
                });
            });
        },
        
        async getBalance() {
            return this.request({ method: 'getBalance' });
        },
        
        async getAddress() {
            return this.request({ method: 'getAddress' });
        },
        
        async sendTransaction(tx) {
            return this.request({ 
                method: 'sendTransaction',
                params: [tx]
            });
        },
        
        async shieldedTransaction(tx) {
            return this.request({
                method: 'shieldedTransaction',
                params: [tx]
            });
        }
    };

    // Inject into window
    window.zekko = zekkoProvider;
    window.ethereum = zekkoProvider; // For compatibility
    
    // Dispatch event for dApps
    window.dispatchEvent(new Event('zekko#initialized'));
    
    console.log('Zekko Wallet provider injected');
})();
