import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bot, ArrowRight } from 'lucide-react';
import { getGeminiChatResponse } from '../services/geminiService';

const FormattedMessage: React.FC<{ text: string }> = ({ text }) => {
  const parts = text.split(/(\*\*.*?\*\*|\n|^\s*\*\s.*$)/gm);
  return (
    <>
      {parts.map((part, i) => {
        if (!part) return null;
        if (part === '\n') return <br key={i} />;
        if (part.startsWith('**') && part.endsWith('**')) {
          return <strong key={i} className="font-bold text-blue-700">{part.slice(2, -2)}</strong>;
        }
        if (part.trim().startsWith('*') && part.trim().length > 1) {
            return (
                <div key={i} className="flex gap-2 pl-4 my-2 items-start">
                    <span className="text-blue-500 font-bold shrink-0">•</span>
                    <span className="text-gray-700 font-medium">{part.trim().slice(1).trim()}</span>
                </div>
            );
        }
        return <span key={i} className="text-gray-800">{part}</span>;
      })}
    </>
  );
};

const Home: React.FC = () => {
  const [messages, setMessages] = useState<{ text: string; sender: 'user' | 'bot' }[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const navigate = useNavigate();
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!inputValue.trim() || isLoading) return;

    const userMsg = inputValue;
    setMessages(prev => [...prev, { text: userMsg, sender: 'user' }]);
    setInputValue('');
    setIsLoading(true);

    try {
      const botResponse = await getGeminiChatResponse(userMsg);
      setMessages(prev => [...prev, { text: botResponse || "I'm having trouble thinking right now.", sender: 'bot' }]);
    } catch (err) {
      setMessages(prev => [...prev, { text: 'Sorry, I encountered an error. But stay positive!', sender: 'bot' }]);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-white p-8 flex flex-col relative overflow-hidden">
      <header className="mb-10">
        <h1 className="text-4xl font-bold gradient-text">CRACK GD</h1>
      </header>

      <main className="flex-1 flex flex-col md:flex-row gap-10 items-stretch z-10">
        <section className="flex-1 border-r border-blue-100 pr-10">
          <div className="h-[70vh] bg-white border border-gray-900 rounded-2xl p-6 flex flex-col shadow-sm">
            <div ref={scrollRef} className="flex-1 overflow-y-auto mb-4 space-y-4 pr-2">
              {messages.length === 0 && (
                <div className="text-center text-gray-400 mt-20">
                  <div className="bg-blue-50 w-20 h-20 rounded-full flex items-center justify-center mx-auto mb-4">
                    <Bot className="text-blue-500" size={40} />
                  </div>
                  <p className="text-lg font-medium text-gray-600">Your Personal GD Mentor</p>
                  <p className="text-sm">I&apos;m here with positive thoughts to help you excel!</p>
                </div>
              )}
              {messages.map((msg, i) => (
                <div key={i} className={`flex ${msg.sender === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[85%] p-4 rounded-2xl whitespace-pre-wrap leading-relaxed ${
                    msg.sender === 'user'
                      ? 'bg-blue-600 text-white rounded-tr-none shadow-md'
                      : 'bg-white text-gray-800 rounded-tl-none border-2 border-gray-100 shadow-sm'
                  }`}>
                    <div className="prose prose-sm max-w-none text-inherit leading-relaxed">
                      <FormattedMessage text={msg.text} />
                    </div>
                  </div>
                </div>
              ))}
              {isLoading && (
                <div className="flex justify-start">
                  <div className="bg-gray-50 border-2 border-gray-100 p-4 rounded-2xl rounded-tl-none animate-pulse text-gray-500 font-medium">
                    Mentor is thinking...
                  </div>
                </div>
              )}
            </div>
            <form onSubmit={handleSend} className="relative mt-4">
              <input
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder="Ask your mentor anything about GD..."
                className="w-full pl-6 pr-14 py-4 border-2 border-gray-100 rounded-2xl outline-none focus:border-blue-300 transition shadow-sm text-lg bg-white text-gray-900"
              />
              <button type="submit" className="absolute right-4 top-1/2 -translate-y-1/2 w-10 h-10 bg-blue-500 text-white rounded-full flex items-center justify-center hover:bg-blue-600 transition shadow-md">
                <ArrowRight size={20} />
              </button>
            </form>
          </div>
        </section>

        <section className="flex-1 flex flex-col items-center justify-center text-center">
          <div className="relative mb-12">
            <div className="absolute inset-0 bg-blue-200/20 blur-3xl rounded-full scale-150 animate-pulse"></div>
            <img
              src="https://cdn-icons-png.flaticon.com/512/4712/4712105.png"
              alt="Bot"
              className="w-56 h-56 drop-shadow-2xl relative z-10 hover:scale-105 transition duration-500"
            />
          </div>
          <h2 className="text-3xl font-bold mb-4">Ready to Shine?</h2>
          <p className="text-gray-500 mb-8 max-w-sm">Every practice session makes you stronger. Let&apos;s build your confidence together!</p>
          <button onClick={() => navigate('/mode-selection')} className="px-14 py-4 bg-gradient-to-r from-blue-500 to-purple-600 text-white text-xl font-bold rounded-full hover:shadow-2xl hover:-translate-y-1 transition duration-300 shadow-xl shadow-blue-100">
            Start Practice Session
          </button>
        </section>
      </main>

      <div className="absolute top-0 left-0 w-full h-full -z-0 pointer-events-none">
        <div className="absolute top-0 right-0 w-1/2 h-1/2 bg-blue-50/20 blur-3xl rounded-full translate-x-1/4 -translate-y-1/4"></div>
        <div className="absolute bottom-0 left-0 w-1/2 h-1/2 bg-purple-50/20 blur-3xl rounded-full -translate-x-1/4 translate-y-1/4"></div>
      </div>
    </div>
  );
};

export default Home;
