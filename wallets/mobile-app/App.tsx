import React, { useState, useEffect } from 'react';
import {
  SafeAreaView,
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Alert,
} from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createStackNavigator } from '@react-navigation/stack';

const Stack = createStackNavigator();

// Main App Component
export default function App() {
  return (
    <NavigationContainer>
      <Stack.Navigator
        screenOptions={{
          headerStyle: {
            backgroundColor: '#1a1a2e',
          },
          headerTintColor: '#eee',
          headerTitleStyle: {
            fontWeight: 'bold',
          },
        }}
      >
        <Stack.Screen 
          name="Home" 
          component={HomeScreen} 
          options={{ title: 'Zekko Wallet' }}
        />
        <Stack.Screen 
          name="Send" 
          component={SendScreen} 
          options={{ title: 'Send ZKO' }}
        />
        <Stack.Screen 
          name="Receive" 
          component={ReceiveScreen} 
          options={{ title: 'Receive ZKO' }}
        />
        <Stack.Screen 
          name="Shielded" 
          component={ShieldedScreen} 
          options={{ title: 'Shielded Transaction' }}
        />
        <Stack.Screen 
          name="History" 
          component={HistoryScreen} 
          options={{ title: 'Transaction History' }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

// Home Screen
function HomeScreen({ navigation }) {
  const [balance, setBalance] = useState('0.00');
  const [address, setAddress] = useState('0x...');
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    loadWalletData();
  }, []);

  const loadWalletData = async () => {
    // Load wallet data from secure storage
    // Placeholder implementation
    setAddress('0x1234...5678');
    setIsConnected(true);
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView style={styles.scrollView}>
        {/* Balance Card */}
        <View style={styles.balanceCard}>
          <Text style={styles.balanceLabel}>Total Balance</Text>
          <Text style={styles.balanceAmount}>{balance} ZKO</Text>
          <View style={styles.networkBadge}>
            <View style={styles.dot} />
            <Text style={styles.networkText}>Testnet</Text>
          </View>
        </View>

        {/* Action Buttons */}
        <View style={styles.actionsContainer}>
          <TouchableOpacity
            style={styles.actionButton}
            onPress={() => navigation.navigate('Send')}
          >
            <Text style={styles.actionButtonText}>Send</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.actionButton}
            onPress={() => navigation.navigate('Receive')}
          >
            <Text style={styles.actionButtonText}>Receive</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.actionButton}
            onPress={() => navigation.navigate('Shielded')}
          >
            <Text style={styles.actionButtonText}>Shielded</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.actionButton}
            onPress={() => navigation.navigate('History')}
          >
            <Text style={styles.actionButtonText}>History</Text>
          </TouchableOpacity>
        </View>

        {/* Account Info */}
        <View style={styles.accountCard}>
          <Text style={styles.accountLabel}>Account Address</Text>
          <Text style={styles.addressText}>{address}</Text>
          <TouchableOpacity
            style={styles.copyButton}
            onPress={() => copyToClipboard(address)}
          >
            <Text style={styles.copyButtonText}>Copy</Text>
          </TouchableOpacity>
        </View>

        {/* Quick Actions */}
        <View style={styles.quickActions}>
          <Text style={styles.sectionTitle}>Quick Actions</Text>
          <TouchableOpacity style={styles.quickAction}>
            <Text style={styles.quickActionText}>Buy ZKO</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.quickAction}>
            <Text style={styles.quickActionText}>Swap</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.quickAction}>
            <Text style={styles.quickActionText}>Stake</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

// Send Screen
function SendScreen({ navigation }) {
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('');
  const [isSending, setIsSending] = useState(false);

  const handleSend = async () => {
    if (!recipient || !amount) {
      Alert.alert('Error', 'Please fill in all fields');
      return;
    }

    setIsSending(true);
    // Send transaction logic here
    setTimeout(() => {
      setIsSending(false);
      Alert.alert('Success', 'Transaction sent!');
      navigation.goBack();
    }, 2000);
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView style={styles.scrollView}>
        <View style={styles.formContainer}>
          <Text style={styles.label}>Recipient Address</Text>
          <TextInput
            style={styles.input}
            placeholder="0x..."
            value={recipient}
            onChangeText={setRecipient}
            autoCapitalize="none"
          />

          <Text style={styles.label}>Amount (ZKO)</Text>
          <TextInput
            style={styles.input}
            placeholder="0.00"
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
          />

          <TouchableOpacity
            style={[styles.sendButton, isSending && styles.disabledButton]}
            onPress={handleSend}
            disabled={isSending}
          >
            <Text style={styles.sendButtonText}>
              {isSending ? 'Sending...' : 'Send'}
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

// Receive Screen
function ReceiveScreen({ navigation }) {
  const [address] = useState('0x1234...5678');

  const copyAddress = () => {
    copyToClipboard(address);
    Alert.alert('Copied', 'Address copied to clipboard');
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView style={styles.scrollView}>
        <View style={styles.qrContainer}>
          <View style={styles.qrPlaceholder}>
            <Text style={styles.qrText}>QR Code</Text>
          </View>
        </View>

        <View style={styles.addressContainer}>
          <Text style={styles.label}>Your Address</Text>
          <Text style={styles.addressText}>{address}</Text>
          <TouchableOpacity
            style={styles.copyButton}
            onPress={copyAddress}
          >
            <Text style={styles.copyButtonText}>Copy Address</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

// Shielded Screen
function ShieldedScreen({ navigation }) {
  return (
    <SafeAreaView style={styles.container}>
      <ScrollView style={styles.scrollView}>
        <View style={styles.infoCard}>
          <Text style={styles.infoTitle}>Shielded Transactions</Text>
          <Text style={styles.infoText}>
            Send ZKO privately using zero-knowledge proofs. 
            Your transaction details are hidden from the public ledger.
          </Text>
        </View>

        <TouchableOpacity style={styles.actionButton}>
          <Text style={styles.actionButtonText}>Create Shielded Send</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

// History Screen
function HistoryScreen({ navigation }) {
  const transactions = [
    { id: 1, type: 'Send', amount: '-100 ZKO', date: '2026-05-18' },
    { id: 2, type: 'Receive', amount: '+500 ZKO', date: '2026-05-17' },
    { id: 3, type: 'Shielded', amount: '-200 ZKO', date: '2026-05-16' },
  ];

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView style={styles.scrollView}>
        {transactions.map((tx) => (
          <View key={tx.id} style={styles.transactionCard}>
            <Text style={styles.txType}>{tx.type}</Text>
            <Text style={styles.txAmount}>{tx.amount}</Text>
            <Text style={styles.txDate}>{tx.date}</Text>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

// Helper function
function copyToClipboard(text) {
  // Clipboard implementation
  console.log('Copied:', text);
}

// Styles
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#1a1a2e',
  },
  scrollView: {
    flex: 1,
  },
  balanceCard: {
    background: 'linear-gradient(135deg, #667eea, #764ba2)',
    borderRadius: 16,
    padding: 24,
    margin: 16,
    backgroundColor: '#667eea',
  },
  balanceLabel: {
    color: 'rgba(255, 255, 255, 0.8)',
    fontSize: 14,
    marginBottom: 8,
  },
  balanceAmount: {
    color: '#fff',
    fontSize: 36,
    fontWeight: 'bold',
  },
  networkBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#4ade80',
    marginRight: 6,
  },
  networkText: {
    color: 'rgba(255, 255, 255, 0.8)',
    fontSize: 12,
  },
  actionsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    marginBottom: 16,
  },
  actionButton: {
    backgroundColor: '#16213e',
    borderWidth: 1,
    borderColor: '#667eea',
    borderRadius: 12,
    padding: 16,
    width: '48%',
    marginBottom: 8,
    alignItems: 'center',
  },
  actionButtonText: {
    color: '#eee',
    fontSize: 16,
    fontWeight: '600',
  },
  accountCard: {
    backgroundColor: '#16213e',
    borderRadius: 12,
    padding: 16,
    margin: 16,
  },
  accountLabel: {
    color: 'rgba(255, 255, 255, 0.7)',
    fontSize: 12,
    marginBottom: 8,
  },
  addressText: {
    color: '#eee',
    fontSize: 14,
    fontFamily: 'monospace',
    marginBottom: 12,
  },
  copyButton: {
    backgroundColor: '#667eea',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  copyButtonText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  quickActions: {
    paddingHorizontal: 16,
  },
  sectionTitle: {
    color: '#eee',
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 12,
  },
  quickAction: {
    backgroundColor: '#16213e',
    borderRadius: 12,
    padding: 16,
    marginBottom: 8,
  },
  quickActionText: {
    color: '#eee',
    fontSize: 16,
  },
  formContainer: {
    padding: 16,
  },
  label: {
    color: '#eee',
    fontSize: 14,
    marginBottom: 8,
    marginTop: 16,
  },
  input: {
    backgroundColor: '#16213e',
    borderRadius: 8,
    padding: 16,
    color: '#eee',
    fontSize: 16,
    borderWidth: 1,
    borderColor: '#333',
  },
  sendButton: {
    backgroundColor: '#667eea',
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    marginTop: 24,
  },
  disabledButton: {
    backgroundColor: '#333',
  },
  sendButtonText: {
    color: '#fff',
    fontSize: 18,
    fontWeight: 'bold',
  },
  qrContainer: {
    alignItems: 'center',
    padding: 32,
  },
  qrPlaceholder: {
    width: 200,
    height: 200,
    backgroundColor: '#fff',
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  qrText: {
    color: '#1a1a2e',
    fontSize: 16,
  },
  addressContainer: {
    padding: 16,
  },
  infoCard: {
    backgroundColor: '#16213e',
    borderRadius: 12,
    padding: 16,
    margin: 16,
  },
  infoTitle: {
    color: '#eee',
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 8,
  },
  infoText: {
    color: 'rgba(255, 255, 255, 0.7)',
    fontSize: 14,
    lineHeight: 20,
  },
  transactionCard: {
    backgroundColor: '#16213e',
    borderRadius: 12,
    padding: 16,
    margin: 16,
    marginBottom: 8,
  },
  txType: {
    color: '#eee',
    fontSize: 16,
    fontWeight: 'bold',
  },
  txAmount: {
    color: '#4ade80',
    fontSize: 16,
    marginTop: 4,
  },
  txDate: {
    color: 'rgba(255, 255, 255, 0.5)',
    fontSize: 12,
    marginTop: 4,
  },
});
